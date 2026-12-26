import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { serveWebsite } from "./support/website";

const now = Date.now();
const workflow = "jive-agentic-workflow-skill-refinement";
const first = {
  postId: "first", section: "platform", title: "Test the small-screen layout",
  body: "Plain <b>text</b>. See https://example.com/feedback.",
  packageName: null, createdAt: now - 1000, editedAt: null, author: { username: "another-author" },
  canEdit: false, canRemove: true, score: 2, myVote: 0,
};
const second = {
  ...first, postId: "second", title: "A second post", body: "Test the install page.",
  author: { username: "fixture-author" }, canEdit: true, score: 1,
};
const longPost = {
  ...first, postId: "long", section: "abstractions", title: "A long post for a small screen",
  body: "The complete text should wrap on small screens. ".repeat(8) + "unbroken".repeat(25),
};
const comments = [
  { commentId: "older", postId: "first", body: "First comment", createdAt: now - 900, editedAt: null,
    author: { username: "another-author" }, canEdit: false, canRemove: true, score: 0, myVote: 0 },
  { commentId: "newer", postId: "first", body: "Second comment", createdAt: now - 400, editedAt: null,
    author: { username: "fixture-author" }, canEdit: true, canRemove: true, score: 1, myVote: 0 },
];
const matrix = [360, 412].flatMap((width) =>
  (["flat", "boxed"] as const).flatMap((style) => (["light", "dark"] as const).map((scheme) => ({ width, style, scheme }))),
);

test.each(matrix)("Feedback at $width px in $scheme with $style tabs", async ({ width, style, scheme }) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { origin } = yield* serveWebsite();
    const { page, pageErrors } = yield* openWebsiteInBrowser({
      origin, productionServerUrl: convexUrl, localServerUrl: origin,
      productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
    });
    let posts: Array<Omit<typeof first, "packageName"> & { packageName: string | null }> = [first, second, longPost].map((entry) => ({ ...entry }));
    let replies = comments.map((entry) => ({ ...entry }));
    const mutations: string[] = [];
    const packageEdits: Array<string | null | undefined> = [];
    let splitComments = false;
    let connectorOffline = true;
    let externalOpens = 0;
    mkdirSync(".e2e/layout", { recursive: true });
    const capture = (label: string) => page.screenshot({ path: ".e2e/layout/feedback-" + [width, style, scheme, label].join("-") + ".png" });
    const community = page.getByRole("tablist", { name: "Community", exact: true });
    const feedback = page.getByRole("tablist", { name: "Feedback", exact: true });
    const row = page.getByRole("article", { name: "another-author", exact: true });
    const own = page.getByRole("article", { name: "fixture-author", exact: true });
    const feeds = (items: unknown[]) => ({ page: items, continueCursor: "", isDone: true });

    yield* inBrowser("navigate through all three levels and wrap untrusted text", async () => {
      await page.setViewportSize({ width, height: width === 360 ? 640 : 915 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin) return await route.continue();
        if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
        const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
        if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
        if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
        const body = request.postDataJSON();
        const path = body?.path?.replace(".js:", ":");
        const input = body?.args?.[0];
        let value: unknown;
        switch (path) {
          case "sessions:renew": value = { username: "fixture-author", sessionExpiresAt: now + 1_200_000 }; break;
          case "accounts:me": value = { username: "fixture-author", createdAt: 0, passkeys: [] }; break;
          case "accounts:preferences": value = { appearance: "system", tabStyle: style }; break;
          case "workflows:list": value = [{ name: workflow, npmUrl: "https://www.npmjs.com/package/" + workflow }]; break;
          case "feedback:listPosts": {
            if (input.section === "connectors" && connectorOffline) return await route.abort();
            const items = posts.filter((item) => item.section === input.section).sort((left, right) => right.score - left.score || right.createdAt - left.createdAt);
            value = input.section === "platform" && items.length > 1 && input.paginationOpts.cursor === null
              ? { page: items.slice(0, 1), continueCursor: "next-posts", isDone: false }
              : feeds(input.paginationOpts.cursor === "next-posts" ? items.slice(1) : items);
            break;
          }
          case "feedback:listComments": {
            const items = replies.filter((entry) => entry.postId === input.postId);
            const { cursor, endCursor } = input.paginationOpts;
            if (!splitComments || items.length < 2) value = feeds(items);
            else if (cursor === null && endCursor === undefined) value = {
              ...feeds(items.slice(0, 1)), continueCursor: "comments-end", splitCursor: "comments-middle", pageStatus: "SplitRequired",
            };
            else if (cursor === null && endCursor === "comments-middle") value = feeds(items.slice(0, 1));
            else if (cursor === "comments-middle" && endCursor === "comments-end") value = feeds(items.slice(1));
            else throw new Error("Unexpected comment cursor range");
            break;
          }
          case "feedback:createPost":
            mutations.push(path);
            value = "created-" + input.section;
            posts.push({ ...second, postId: String(value), section: input.section, title: input.title, body: input.body, packageName: input.packageName ?? null, score: 0 });
            break;
          case "feedback:editPost":
            mutations.push(path);
            packageEdits.push(input.packageName);
            posts = posts.map((entry) => entry.postId === input.postId ? {
              ...entry, title: input.title, body: input.body,
              ...(input.packageName === undefined ? {} : { packageName: input.packageName }),
            } : entry);
            value = null;
            break;
          case "feedback:deletePost":
            mutations.push(path);
            posts = posts.filter((entry) => entry.postId !== input.postId);
            value = null;
            break;
          case "feedback:createComment":
            mutations.push(path);
            replies.push({ ...comments[1]!, commentId: "created-comment", postId: input.postId, body: input.body });
            value = "created-comment";
            break;
          case "feedback:editComment":
            mutations.push(path);
            replies = replies.map((entry) => entry.commentId === input.commentId ? { ...entry, body: input.body } : entry);
            value = null;
            break;
          case "feedback:deleteComment":
            mutations.push(path);
            replies = replies.filter((entry) => entry.commentId !== input.commentId);
            value = null;
            break;
          case "feedback:votePost": {
            mutations.push(path);
            const entry = posts.find((item) => item.postId === input.postId)!;
            entry.score += input.vote - entry.myVote;
            entry.myVote = input.vote;
            value = { score: entry.score, myVote: entry.myVote };
            break;
          }
          case "feedback:voteComment": {
            mutations.push(path);
            const entry = replies.find((item) => item.commentId === input.commentId)!;
            entry.score += input.vote - entry.myVote;
            entry.myVote = input.vote;
            value = { score: entry.score, myVote: entry.myVote };
            break;
          }
          default: return await route.abort();
        }
        await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
      });
      await page.context().route("https://example.com/feedback", (route) => {
        ++externalOpens;
        return route.fulfill({ body: "Link fixture" });
      });
      await page.goto(origin + "/community/feedback");
      await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
      await capture("signed-out");
      await page.evaluate(() => sessionStorage.setItem("jive.session.token", "fixture-feedback"));
      await page.goto(origin + "/community");
      await community.getByRole("tab", { name: "Feedback", exact: true }).click();
      await feedback.getByRole("tab", { name: "Platform", selected: true }).waitFor();
      await row.getByText(first.title, { exact: true }).waitFor();
      expect(await feedback.getByRole("tab").evaluateAll((all) => all.map((item) => item.getAttribute("aria-label"))))
        .toEqual(["Platform", "Workflows", "Connectors", "Abstractions"]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await row.getByText("Plain <b>text</b>.", { exact: false }).count()).toBe(1);
      expect(await row.locator("b").count()).toBe(0);
      expect(externalOpens).toBe(0);
      expect(await row.getByRole("button", { name: "Edit post" }).count()).toBe(0);
      await row.getByRole("button", { name: "Delete post" }).waitFor();
      await capture("platform");
      await feedback.getByRole("tab", { name: "Workflows", exact: true }).click();
      await page.getByText("No posts", { exact: true }).waitFor();
      await page.getByRole("button", { name: "New post" }).click();
      await page.getByRole("tablist", { name: "Package", exact: true }).getByRole("tab").click();
      await page.getByRole("button", { name: workflow, exact: true }).waitFor();
      await capture("package-picker");
      await page.getByRole("button", { name: workflow, exact: true }).click();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await feedback.getByRole("tab", { name: "Connectors", exact: true }).click();
      await page.getByText("Offline", { exact: true }).waitFor();
      await capture("connectors-failed");
      if (width === 360 && style === "flat" && scheme === "light") {
        connectorOffline = false;
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.getByText("No posts", { exact: true }).waitFor({ timeout: 3000 });
      }
      await feedback.getByRole("tab", { name: "Abstractions", exact: true }).click();
      await page.getByText(longPost.title, { exact: true }).waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await capture("abstractions-long");
      await feedback.getByRole("tab", { name: "Platform", exact: true }).click();
      await row.getByRole("button", { name: "Comments", exact: true }).click();
      await row.getByText("Second comment", { exact: true }).waitFor();
      await capture("comments");
    });

    if (width === 360 && style === "flat" && scheme === "light") {
      yield* inBrowser("vote, edit, comment and confirm removal through the visible controls", async () => {
        const link = page.context().waitForEvent("page");
        await row.getByRole("link", { name: "https://example.com/feedback" }).click();
        const opened = await link;
        await opened.waitForURL("https://example.com/feedback");
        await opened.close();
        expect(externalOpens).toBe(1);
        await row.getByRole("button", { name: "Hide comments" }).click();
        await page.getByRole("button", { name: "More", exact: true }).click();
        await own.getByText(second.title, { exact: true }).waitFor();
        for (const name of ["Upvote", "Downvote", "Downvote"]) {
          const button = row.getByRole("button", { name, exact: true });
          const current = await button.getAttribute("aria-pressed");
          await button.click();
          await row.getByRole("button", { name, exact: true, pressed: current !== "true" }).waitFor();
        }
        await own.getByRole("button", { name: "Edit post", exact: true }).click();
        const editedTitle = "  Edited post  ";
        const editedPostBody = "  Edited post body\nSecond line  ";
        await own.getByLabel("Title", { exact: true }).fill(editedTitle);
        await own.getByRole("textbox", { name: "Post", exact: true }).fill(editedPostBody);
        await own.getByRole("button", { name: "Save", exact: true }).click();
        await own.getByText("Edited post", { exact: true }).waitFor();
        expect(posts.find(({ postId }) => postId === second.postId)).toMatchObject({ title: editedTitle, body: editedPostBody });
        splitComments = true;
        await row.getByRole("button", { name: "Comments", exact: true }).click();
        await row.getByText("Second comment", { exact: true }).waitFor();
        expect(await row.getByText("First comment", { exact: true }).count()).toBe(1);
        await row.getByRole("button", { name: "Add comment", exact: true }).click();
        const comment = row.getByRole("textbox", { name: "Comment", exact: true });
        expect(await comment.evaluate((element) => element.tagName)).toBe("TEXTAREA");
        const commentBody = "  New comment\nSecond line  ";
        await comment.fill(commentBody);
        await row.getByRole("button", { name: "Comment", exact: true }).click();
        await row.getByText("New comment Second line", { exact: true }).waitFor();
        expect(replies.find(({ commentId }) => commentId === "created-comment")?.body).toBe(commentBody);
        const newComment = row.getByRole("group", { name: "fixture-author", exact: true }).filter({ hasText: "New comment" });
        await newComment.getByRole("button", { name: "Upvote", exact: true }).click();
        await newComment.getByRole("button", { name: "Upvote", exact: true, pressed: true }).waitFor();
        await newComment.getByRole("button", { name: "Edit comment" }).click();
        const editedComment = "  New comment, edited  ";
        await newComment.getByRole("textbox", { name: "Comment", exact: true }).fill(editedComment);
        await newComment.getByRole("button", { name: "Save", exact: true }).click();
        await newComment.getByText("New comment, edited", { exact: true }).waitFor();
        expect(replies.find(({ commentId }) => commentId === "created-comment")?.body).toBe(editedComment);
        await newComment.getByRole("button", { name: "Delete comment" }).click();
        await newComment.getByRole("button", { name: "Confirm delete comment" }).click();
        await newComment.waitFor({ state: "detached" });
        await row.getByRole("button", { name: "Delete post", exact: true }).click();
        await row.getByRole("button", { name: "Confirm delete post", exact: true }).waitFor();
        expect(mutations).not.toContain("feedback:deletePost");
        await row.getByRole("button", { name: "Confirm delete post", exact: true }).click();
        await row.waitFor({ state: "detached" });
        await page.getByRole("button", { name: "New post", exact: true }).click();
        const title = "  A new post  ";
        const body = "  Text from the composer\nSecond line  ";
        await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
        await page.getByRole("textbox", { name: "Post", exact: true }).fill(body);
        await page.getByRole("button", { name: "Post", exact: true }).click();
        await own.filter({ hasText: "A new post" }).getByText("A new post", { exact: true }).waitFor();
        expect(posts.find(({ postId }) => postId === "created-platform")).toMatchObject({ title, body, packageName: null });

        await feedback.getByRole("tab", { name: "Workflows", exact: true }).click();
        await page.getByRole("button", { name: "New post" }).click();
        const packageTab = page.getByRole("tablist", { name: "Package", exact: true }).getByRole("tab");
        await packageTab.click();
        await page.getByRole("button", { name: workflow, exact: true }).click();
        await page.getByRole("textbox", { name: "Title", exact: true }).fill("Workflow discussion");
        await page.getByRole("textbox", { name: "Post", exact: true }).fill("Discuss this workflow");
        await page.getByRole("button", { name: "Post", exact: true }).click();
        await own.getByText(workflow, { exact: true }).waitFor();
        await own.getByRole("button", { name: "Edit post", exact: true }).click();
        await own.getByRole("textbox", { name: "Title", exact: true }).fill("Updated workflow discussion");
        await own.getByRole("button", { name: "Save", exact: true }).click();
        await own.getByText("Updated workflow discussion", { exact: true }).waitFor();
        expect(posts.find(({ postId }) => postId === "created-workflows")?.packageName).toBe(workflow);
        await own.getByRole("button", { name: "Edit post", exact: true }).click();
        await packageTab.click();
        await page.getByRole("button", { name: "None", exact: true }).click();
        await own.getByRole("button", { name: "Save", exact: true }).click();
        await own.getByText(workflow, { exact: true }).waitFor({ state: "detached" });
        expect(packageEdits).toEqual([undefined, undefined, null]);
        expect(mutations).toEqual(["feedback:votePost", "feedback:votePost", "feedback:votePost", "feedback:editPost", "feedback:createComment", "feedback:voteComment", "feedback:editComment", "feedback:deleteComment", "feedback:deletePost", "feedback:createPost", "feedback:createPost", "feedback:editPost", "feedback:editPost"]);
      });
    }
    expect(pageErrors).toEqual([]);
  })));
}, 50_000);
