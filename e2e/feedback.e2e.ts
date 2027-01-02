import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Array as Arr, Effect, Option, Schema } from "effect";
import { mkdirSync } from "node:fs";
import { ABSENT } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";
import { textArg } from "./support/postedCall";
import { getAttribute } from "./support/read";

const now = Date.now();
const workflow = "jive-agentic-workflow-skill-refinement";
/** The sections whose posts name a package of Jive's public index, and two of the packages it has for each. */
const indexedSections = [
  { tab: "Connectors", section: "connectors", kind: "connector", named: "jive-connector-npm", other: "jive-connector-github" },
  { tab: "Abstractions", section: "abstractions", kind: "abstraction", named: "jive-abstract-library", other: "jive-abstract-app-expo" },
];
const first = {
  postId: "first",
  section: "platform",
  title: "Test the small-screen layout",
  body: "Plain <b>text</b>. See https://example.com/feedback.",
  packageName: ABSENT,
  createdAt: now - 1000,
  editedAt: ABSENT,
  author: { username: "another-author" },
  canEdit: false,
  canRemove: true,
  score: 2,
  myVote: 0,
};
const second = {
  ...first,
  postId: "second",
  title: "A second post",
  body: "Test the install page.",
  author: { username: "fixture-author" },
  canEdit: true,
  score: 1,
};
const longPost = {
  ...first,
  postId: "long",
  section: "abstractions",
  title: "A long post for a small screen",
  body: "The complete text should wrap on small screens. ".repeat(8) + "unbroken".repeat(25),
};
const ownComment = { author: { username: "fixture-author" }, canEdit: true, canRemove: true, score: 1, myVote: 0, editedAt: ABSENT, createdAt: now - 400 };
const comments = [
  {
    commentId: "older",
    postId: "first",
    body: "First comment",
    createdAt: now - 900,
    editedAt: ABSENT,
    author: { username: "another-author" },
    canEdit: false,
    canRemove: true,
    score: 0,
    myVote: 0,
  },
  {
    commentId: "newer",
    postId: "first",
    body: "Second comment",
    createdAt: now - 400,
    editedAt: ABSENT,
    author: { username: "fixture-author" },
    canEdit: true,
    canRemove: true,
    score: 1,
    myVote: 0,
  },
];
/** Where a page of a feed begins and ends, each none where the feed itself does. */
const Pagination = Schema.Struct({ maybeCursor: Schema.OptionFromNullOr(Schema.String), maybeEndCursor: Schema.OptionFromOptionalNullOr(Schema.String) }).pipe(
  Schema.encodeKeys({ maybeCursor: "cursor", maybeEndCursor: "endCursor" }),
);
const readPagination = Schema.decodeUnknownSync(Schema.Struct({ paginationOpts: Pagination }));
const matrix = [360, 412].flatMap((width) =>
  (["flat", "boxed"] as const).flatMap((style) => (["light", "dark"] as const).map((scheme) => ({ width, style, scheme }))),
);

test.each(matrix)(
  "Feedback at $width px in $scheme with $style tabs",
  async ({ width, style, scheme }) => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { origin } = yield* serveWebsite();
          const { page, pageErrors } = yield* openWebsiteInBrowser({
            origin,
            productionServerUrl: convexUrl,
            localServerUrl: origin,
            productionSiteUrl: convexSiteUrl,
            localSiteUrl: origin,
          });
          let posts = [first, second, longPost].map((entry) => ({ ...entry }));
          let replies = comments.map((entry) => ({ ...entry }));
          const mutations: string[] = [];
          /** The package each edit of a post named: nothing, or one package or none. */
          const packageEdits: Array<ReadonlyArray<unknown>> = [];
          /** Counts a vote on the one of these entries it is for, as the server does. */
          const vote = <Entry extends { score: number; myVote: number }>(entries: ReadonlyArray<Entry>, isVoted: (entry: Entry) => boolean, given: number) => {
            const entry = Option.getOrThrow(Arr.findFirst(entries, isVoted));
            entry.score += given - entry.myVote;
            entry.myVote = given;
            return { score: entry.score, myVote: entry.myVote };
          };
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
            await playServers(page, {
              origin,
              answer: async (call) => {
                const { name: called, args } = call;
                const text = (name: string) => textArg(call, name);
                if (called.startsWith("feedback:") && !called.startsWith("feedback:list")) mutations.push(called);
                let value: unknown;
                switch (called) {
                  case "sessions:renew":
                    value = { username: "fixture-author", sessionExpiresAt: now + 1_200_000 };
                    break;
                  case "accounts:me":
                    value = { username: "fixture-author", createdAt: 0, passkeys: [] };
                    break;
                  case "accounts:preferences":
                    value = { appearance: "system", tabStyle: style };
                    break;
                  case "workflows:list":
                    value = [{ name: workflow, npmUrl: "https://www.npmjs.com/package/" + workflow }];
                    break;
                  case "packageIndex:list":
                    value = indexedSections
                      .filter(({ kind }) => kind === args["kind"])
                      .flatMap(({ kind, named, other }) =>
                        [other, named].map((name) => ({ name, kind, firstSeenAt: 0, npmUrl: "https://www.npmjs.com/package/" + name })),
                      );
                    break;
                  case "feedback:listPosts": {
                    if (args["section"] === "connectors" && connectorOffline) return UNREACHABLE;
                    const items = posts
                      .filter((item) => item.section === args["section"])
                      .sort((left, right) => right.score - left.score || right.createdAt - left.createdAt);
                    const { maybeCursor } = readPagination(args).paginationOpts;
                    value =
                      args["section"] === "platform" && items.length > 1 && Option.isNone(maybeCursor)
                        ? { page: items.slice(0, 1), continueCursor: "next-posts", isDone: false }
                        : feeds(Option.contains(maybeCursor, "next-posts") ? items.slice(1) : items);
                    break;
                  }
                  case "feedback:listComments": {
                    const items = replies.filter((entry) => entry.postId === args["postId"]);
                    const { maybeCursor, maybeEndCursor } = readPagination(args).paginationOpts;
                    const range = [maybeCursor, maybeEndCursor].map((maybeEnd) => Option.getOrElse(maybeEnd, () => "open")).join(" to ");
                    if (!splitComments || items.length < 2) value = feeds(items);
                    else if (range === "open to open")
                      value = {
                        ...feeds(items.slice(0, 1)),
                        continueCursor: "comments-end",
                        splitCursor: "comments-middle",
                        pageStatus: "SplitRequired",
                      };
                    else if (range === "open to comments-middle") value = feeds(items.slice(0, 1));
                    else if (range === "comments-middle to comments-end") value = feeds(items.slice(1));
                    else throw new Error("Unexpected comment cursor range " + range);
                    break;
                  }
                  case "feedback:createPost": {
                    const postId = "created-" + text("section");
                    posts.push({
                      ...second,
                      postId,
                      section: text("section"),
                      title: text("title"),
                      body: text("body"),
                      packageName: "packageName" in args ? args["packageName"] : ABSENT,
                      score: 0,
                    });
                    value = postId;
                    break;
                  }
                  case "feedback:editPost": {
                    const named = "packageName" in args ? { packageName: args["packageName"] } : {};
                    packageEdits.push(Object.values(named));
                    posts = posts.map((entry) => (entry.postId === args["postId"] ? { ...entry, title: text("title"), body: text("body"), ...named } : entry));
                    value = ABSENT;
                    break;
                  }
                  case "feedback:deletePost":
                    posts = posts.filter((entry) => entry.postId !== args["postId"]);
                    value = ABSENT;
                    break;
                  case "feedback:createComment":
                    replies.push({ ...ownComment, commentId: "created-comment", postId: text("postId"), body: text("body") });
                    value = "created-comment";
                    break;
                  case "feedback:editComment":
                    replies = replies.map((entry) => (entry.commentId === args["commentId"] ? { ...entry, body: text("body") } : entry));
                    value = ABSENT;
                    break;
                  case "feedback:deleteComment":
                    replies = replies.filter((entry) => entry.commentId !== args["commentId"]);
                    value = ABSENT;
                    break;
                  case "feedback:votePost":
                    value = vote(posts, ({ postId }) => postId === args["postId"], Number(args["vote"]));
                    break;
                  case "feedback:voteComment":
                    value = vote(replies, ({ commentId }) => commentId === args["commentId"], Number(args["vote"]));
                    break;
                  default:
                    return UNREACHABLE;
                }
                return value;
              },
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
            expect(await feedback.getByRole("tab").evaluateAll((all) => all.map((item) => window.inPage.attribute(item, "aria-label")))).toEqual([
              "Platform",
              "Workflows",
              "Connectors",
              "Abstractions",
            ]);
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
            await page.getByText("Couldn’t load posts. Couldn’t reach Jive’s server. Check your internet connection and try again.", { exact: true }).waitFor();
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
                const wasPressed = Option.contains(await getAttribute(button, "aria-pressed"), "true");
                await button.click();
                await row.getByRole("button", { name, exact: true, pressed: !wasPressed }).waitFor();
              }
              await own.getByRole("button", { name: "Edit post", exact: true }).click();
              const editedTitle = "  Edited post  ";
              const editedPostBody = "  Edited post body\nSecond line  ";
              await own.getByLabel("Title", { exact: true }).fill(editedTitle);
              await own.getByRole("textbox", { name: "Post", exact: true }).fill(editedPostBody);
              await own.getByRole("button", { name: "Save", exact: true }).click();
              await own.getByText("Edited post", { exact: true }).waitFor();
              expect(posts.filter(({ postId }) => postId === second.postId)).toMatchObject([{ title: editedTitle, body: editedPostBody }]);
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
              expect(replies.filter(({ commentId }) => commentId === "created-comment")).toMatchObject([{ body: commentBody }]);
              const newComment = row.getByRole("group", { name: "fixture-author", exact: true }).filter({ hasText: "New comment" });
              await newComment.getByRole("button", { name: "Upvote", exact: true }).click();
              await newComment.getByRole("button", { name: "Upvote", exact: true, pressed: true }).waitFor();
              await newComment.getByRole("button", { name: "Edit comment" }).click();
              const editedComment = "  New comment, edited  ";
              await newComment.getByRole("textbox", { name: "Comment", exact: true }).fill(editedComment);
              await newComment.getByRole("button", { name: "Save", exact: true }).click();
              await newComment.getByText("New comment, edited", { exact: true }).waitFor();
              expect(replies.filter(({ commentId }) => commentId === "created-comment")).toMatchObject([{ body: editedComment }]);
              await newComment.getByRole("button", { name: "Delete comment" }).click();
              await newComment.getByRole("button", { name: "Confirm delete comment" }).click();
              await newComment.waitFor({ state: "detached" });
              await row.getByRole("button", { name: "Delete post", exact: true }).click();
              await row.getByRole("button", { name: "Confirm delete post", exact: true }).waitFor();
              expect(mutations).not.toContain("feedback:deletePost");
              await row.getByRole("button", { name: "Confirm delete post", exact: true }).click();
              await row.waitFor({ state: "detached" });
              await page.getByRole("button", { name: "New post", exact: true }).click();
              expect(await page.getByLabel("Package", { exact: true }).count()).toBe(0);
              const title = "  A new post  ";
              const body = "  Text from the composer\nSecond line  ";
              await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
              await page.getByRole("textbox", { name: "Post", exact: true }).fill(body);
              await page.getByRole("button", { name: "Post", exact: true }).click();
              await own.filter({ hasText: "A new post" }).getByText("A new post", { exact: true }).waitFor();
              expect(posts.filter(({ postId }) => postId === "created-platform")).toMatchObject([{ title, body, packageName: ABSENT }]);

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
              expect(posts.filter(({ postId }) => postId === "created-workflows")).toMatchObject([{ packageName: workflow }]);
              await own.getByRole("button", { name: "Edit post", exact: true }).click();
              await packageTab.click();
              await page.getByRole("button", { name: "None", exact: true }).click();
              await own.getByRole("button", { name: "Save", exact: true }).click();
              await own.getByText(workflow, { exact: true }).waitFor({ state: "detached" });
              expect(packageEdits).toEqual([[], [], [ABSENT]]);
              for (const { tab, section, named, other } of indexedSections) {
                await feedback.getByRole("tab", { name: tab, exact: true }).click();
                await page.getByRole("button", { name: "New post" }).click();
                await packageTab.click();
                await page.getByRole("button", { name: named, exact: true }).click();
                await page.getByRole("textbox", { name: "Title", exact: true }).fill("Package discussion");
                await page.getByRole("textbox", { name: "Post", exact: true }).fill("Discuss this package");
                await page.getByRole("button", { name: "Post", exact: true }).click();
                await own.getByText(named, { exact: true }).waitFor();
                expect(posts.filter(({ postId }) => postId === "created-" + section)).toMatchObject([{ packageName: named }]);
                await own.getByRole("button", { name: "Edit post", exact: true }).click();
                await packageTab.click();
                await page.getByRole("button", { name: other, exact: true }).click();
                await own.getByRole("button", { name: "Save", exact: true }).click();
                await own.getByText(other, { exact: true }).waitFor();
                await own.getByRole("button", { name: "Edit post", exact: true }).click();
                await packageTab.click();
                await page.getByRole("button", { name: "None", exact: true }).click();
                await own.getByRole("button", { name: "Save", exact: true }).click();
                await own.getByText(other, { exact: true }).waitFor({ state: "detached" });
              }
              expect(packageEdits.slice(3)).toEqual(indexedSections.flatMap(({ other }) => [[other], [ABSENT]]));
              expect(mutations).toEqual([
                "feedback:votePost",
                "feedback:votePost",
                "feedback:votePost",
                "feedback:editPost",
                "feedback:createComment",
                "feedback:voteComment",
                "feedback:editComment",
                "feedback:deleteComment",
                "feedback:deletePost",
                "feedback:createPost",
                "feedback:createPost",
                "feedback:editPost",
                "feedback:editPost",
                ...indexedSections.flatMap(() => ["feedback:createPost", "feedback:editPost", "feedback:editPost"]),
              ]);
            });
          }
          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  50_000,
);
