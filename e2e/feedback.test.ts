import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { serveWebsite } from "./support/website";

const now = Date.now();
const workflow = "jive-agentic-skill-refinement";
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
    let posts = [first, second, longPost].map((entry) => ({ ...entry }));
    let replies = comments.map((entry) => ({ ...entry }));
    const mutations: string[] = [];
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
          case "workflows:list": value = { collectedAt: now, workflows: [{ name: workflow, description: "", version: "0.1.0",
            publishedAt: now, npmUrl: "https://example.com/npm", repositoryUrl: null }] }; break;
          case "feedback:listPosts": {
            if (input.section === "connectors") return await route.abort();
            const items = posts.filter((item) => item.section === input.section).sort((left, right) => right.score - left.score || right.createdAt - left.createdAt);
            value = input.section === "platform" && items.length > 1 && input.paginationOpts.cursor === null
              ? { page: items.slice(0, 1), continueCursor: "next-posts", isDone: false }
              : feeds(input.paginationOpts.cursor === "next-posts" ? items.slice(1) : items);
            break;
          }
          case "feedback:listComments": value = feeds(replies.filter((entry) => entry.postId === input.postId)); break;
          case "feedback:createPost":
            mutations.push(path);
            posts.push({ ...second, postId: "created", section: input.section, title: input.title, body: input.body, packageName: input.packageName ?? null, score: 0 });
            value = "created";
            break;
          case "feedback:editPost":
            mutations.push(path);
            posts = posts.map((entry) => entry.postId === input.postId ? { ...entry, title: input.title, body: input.body } : entry);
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
        await own.getByLabel("Title", { exact: true }).fill("Edited post");
        await own.getByRole("button", { name: "Save", exact: true }).click();
        await own.getByText("Edited post", { exact: true }).waitFor();
        await row.getByRole("button", { name: "Comments", exact: true }).click();
        await row.getByRole("button", { name: "Add comment", exact: true }).click();
        const comment = row.getByRole("textbox", { name: "Comment", exact: true });
        expect(await comment.evaluate((element) => element.tagName)).toBe("TEXTAREA");
        await comment.fill("New comment\nSecond line");
        await row.getByRole("button", { name: "Comment", exact: true }).click();
        await row.getByText("New comment Second line", { exact: true }).waitFor();
        const newComment = row.getByRole("group", { name: "fixture-author", exact: true }).filter({ hasText: "New comment" });
        await newComment.getByRole("button", { name: "Upvote", exact: true }).click();
        await newComment.getByRole("button", { name: "Upvote", exact: true, pressed: true }).waitFor();
        await newComment.getByRole("button", { name: "Edit comment" }).click();
        await newComment.getByRole("textbox", { name: "Comment", exact: true }).fill("New comment, edited");
        await newComment.getByRole("button", { name: "Save", exact: true }).click();
        await newComment.getByText("New comment, edited", { exact: true }).waitFor();
        await newComment.getByRole("button", { name: "Delete comment" }).click();
        await newComment.getByRole("button", { name: "Confirm delete comment" }).click();
        await newComment.waitFor({ state: "detached" });
        await row.getByRole("button", { name: "Delete post", exact: true }).click();
        await row.getByRole("button", { name: "Confirm delete post", exact: true }).waitFor();
        expect(mutations).not.toContain("feedback:deletePost");
        await row.getByRole("button", { name: "Confirm delete post", exact: true }).click();
        await row.waitFor({ state: "detached" });
        await page.getByRole("button", { name: "New post", exact: true }).click();
        await page.getByRole("textbox", { name: "Title", exact: true }).fill("A new post");
        await page.getByRole("textbox", { name: "Post", exact: true }).fill("Text from the composer");
        await page.getByRole("button", { name: "Post", exact: true }).click();
        await own.getByText("A new post", { exact: true }).waitFor();
        expect(mutations).toEqual(["feedback:votePost", "feedback:votePost", "feedback:votePost", "feedback:editPost", "feedback:createComment", "feedback:voteComment", "feedback:editComment", "feedback:deleteComment", "feedback:deletePost", "feedback:createPost"]);
      });
    }
    expect(pageErrors).toEqual([]);
  })));
}, 50_000);
