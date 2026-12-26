import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { ConvexError } from "../convex/functions";
import { ABSENT } from "../testDoubles/absent";
import { openApp, opened, resetApp, servers, TOKEN } from "../testDoubles/drawnApp";
import { nothing, refusing, unreachable, walk } from "../testDoubles/walk";

/** The pages under Community, drawn whole in each of their states. */

const NOW = Date.UTC(2026, 10, 30, 12, 0);
const HOUR = 60 * 60_000;

beforeEach(async () => {
  setSystemTime(NOW);
  await resetApp();
  servers.answer("workflows:list", WORKFLOWS);
});
afterAll(() => {
  setSystemTime();
});

const WORKFLOWS = [
  { name: "jive-agentic-workflow-review", npmUrl: "https://www.npmjs.com/package/jive-agentic-workflow-review" },
  { name: "jive-workflow-odd", npmUrl: "http://example.com" },
  { name: "jive-workflow-signed", npmUrl: "https://someone:secret@example.com" },
];
const POST = {
  postId: "post1",
  section: "platform",
  author: { username: "amber-river-stone" },
  title: "Faster sign-in",
  body: "See https://example.com/a?b=1. Thanks!",
  packageName: ABSENT,
  score: 3,
  myVote: 1,
  canEdit: true,
  canRemove: true,
  createdAt: NOW - HOUR,
  editedAt: ABSENT,
};
const THEIRS = {
  ...POST,
  postId: "post2",
  author: ABSENT,
  title: "Another",
  body: "No link",
  packageName: "jive-connector-npm",
  score: 0,
  myVote: -1,
  canEdit: false,
  canRemove: false,
  createdAt: NOW - 400 * 24 * HOUR,
};
const COMMENT = {
  commentId: "c1",
  postId: "post1",
  author: { username: "cedar" },
  body: "Agreed",
  score: 1,
  myVote: 0,
  canEdit: true,
  canRemove: true,
  createdAt: NOW - HOUR,
  editedAt: ABSENT,
};
const page = (items: ReadonlyArray<object>) => ({ page: items, isDone: true, continueCursor: "end" });

const openFeedback = async () => {
  const app = await openApp();
  await app.press("Community");
  await app.press("Feedback");
  return app;
};

describe("Community's workflows", () => {
  test("are listed, and each opens its package", async () => {
    const app = await openApp();
    await walk(app, [
      ["the workflows", () => app.press("Community")],
      ["one opened", () => app.press("jive-agentic-workflow-review")],
      ["one whose address can't be opened", () => app.press("jive-workflow-odd")],
      ["one whose address carries credentials", () => app.press("jive-workflow-signed")],
      [
        "none",
        async () => {
          servers.answer("workflows:list", []);
          await app.settle();
        },
      ],
      [
        "an answer that is no list",
        async () => {
          servers.answer("workflows:list", {});
          await app.settle();
        },
      ],
      [
        "out of reach",
        async () => {
          servers.fail("workflows:list", new TypeError("Network request failed"));
          await app.settle();
        },
      ],
    ]);
    expect(opened).toEqual(["https://www.npmjs.com/package/jive-agentic-workflow-review"]);
  });
});

describe("feedback", () => {
  test("shows the tabs over the posts", async () => {
    servers.answer("feedback:listPosts", page([POST, THEIRS]));
    const app = await openFeedback();
    expect(app.tree()).toMatchSnapshot();
    await app.close();
  });

  test("shows posts, their comments and what can be done with each", async () => {
    servers.answer("feedback:listPosts", page([POST, THEIRS]));
    servers.answer("feedback:listComments", page([COMMENT]));
    for (const name of ["votePost", "deletePost", "voteComment", "deleteComment", "editComment", "createComment"])
      servers.reply("feedback:" + name, async () => ABSENT);
    const app = await openFeedback();
    await walk(app, [
      ["the posts", nothing],
      ["its link opened", () => app.press("https://example.com/a?b=1")],
      ["the vote taken back", () => app.press("Upvote")],
      [
        "a vote that is refused",
        async () => {
          servers.reply("feedback:votePost", refusing("That post is gone."));
          await app.press("Downvote");
        },
      ],
      ["deleting", () => app.press("Delete post")],
      ["deleting given up", () => app.press("Cancel")],
      ["the comments", () => app.press("Comments")],
      ["a comment being edited", () => app.press("Edit comment")],
      ["its new text", () => app.type("Comment", "Agreed.")],
      ["the comment saved", () => app.press("Save")],
      ["a comment being deleted", () => app.press("Delete comment")],
      ["the comment deleted", () => app.press("Confirm delete comment")],
      ["a new comment", () => app.press("Add comment")],
      ["a new comment's text", () => app.type("Comment", "Me too")],
      ["the comment posted", () => app.press("Comment")],
      [
        "no comments",
        async () => {
          servers.answer("feedback:listComments", page([]));
          await app.settle();
        },
      ],
      ["the comments hidden", () => app.press("Hide comments")],
    ]);
    expect(opened).toEqual(["https://example.com/a?b=1"]);
    expect(servers.calls.filter(({ name }) => name.startsWith("feedback:"))).toEqual([
      { name: "feedback:votePost", args: { sessionToken: TOKEN, postId: "post1", vote: 0 } },
      { name: "feedback:votePost", args: { sessionToken: TOKEN, postId: "post1", vote: -1 } },
      { name: "feedback:editComment", args: { sessionToken: TOKEN, commentId: "c1", body: "Agreed." } },
      { name: "feedback:deleteComment", args: { sessionToken: TOKEN, commentId: "c1" } },
      { name: "feedback:createComment", args: { sessionToken: TOKEN, postId: "post1", body: "Me too" } },
    ]);
  });

  test("a post is written, and said why when it can't be", async () => {
    servers.answer("feedback:listPosts", page([]));
    servers.reply("feedback:createPost", unreachable);
    const app = await openFeedback();
    await walk(app, [
      ["no posts", nothing],
      ["writing", () => app.press("New post")],
      ["a title", () => app.type("Title", "Dark mode")],
      ["a text", () => app.type("Post", "Please")],
      ["not posted", () => app.press("Post")],
      [
        "posted",
        async () => {
          servers.reply("feedback:createPost", async () => "post3");
          await app.press("Post");
        },
      ],
    ]);
    const sent = { sessionToken: TOKEN, section: "platform", title: "Dark mode", body: "Please" };
    expect(servers.callsOf("feedback:createPost")).toEqual([sent, sent]);
  });

  test("a post about a workflow names its package, chosen from the public ones", async () => {
    servers.answer("feedback:listPosts", page([]));
    servers.reply("feedback:createPost", async () => "post3");
    const app = await openFeedback();
    // The strip under Feedback has a Workflows tab of its own.
    await app.pressLast("Workflows");
    await walk(app, [
      ["writing about a workflow", () => app.press("New post")],
      ["the packages", () => app.press("Package")],
      ["one chosen", () => app.press("jive-workflow-odd")],
      ["the packages with one chosen", () => app.press("jive-workflow-odd")],
      [
        "posted",
        async () => {
          await app.pressLast("jive-workflow-odd");
          await app.type("Title", "Odd");
          await app.type("Post", "It is");
          await app.press("Post");
        },
      ],
    ]);
    expect(servers.callsOf("feedback:createPost")).toEqual([
      { sessionToken: TOKEN, section: "workflows", title: "Odd", body: "It is", packageName: "jive-workflow-odd" },
    ]);
  });

  test("a post about a connector names its package in words, and editing sends null once it is cleared", async () => {
    servers.answer("feedback:listPosts", page([{ ...POST, section: "connectors", packageName: "jive-connector-npm" }]));
    servers.reply("feedback:editPost", async () => ABSENT);
    const app = await openFeedback();
    await app.press("Connectors");
    await walk(app, [
      ["editing", () => app.press("Edit post")],
      ["its package cleared", () => app.type("Package", " ")],
      ["saved", () => app.press("Save")],
    ]);
    await expect(Promise.resolve(servers.callsOf("feedback:editPost"))).resolves.toEqual([
      { sessionToken: TOKEN, postId: "post1", title: "Faster sign-in", body: POST.body, packageName: ABSENT },
    ]);
  });

  test("editing sends no package when it stays, and the new one when it changes", async () => {
    servers.answer("feedback:listPosts", page([{ ...POST, section: "connectors", packageName: "jive-connector-npm" }]));
    servers.reply("feedback:editPost", async () => ABSENT);
    const app = await openFeedback();
    await app.press("Connectors");
    await app.press("Edit post");
    await app.type("Title", "Faster");
    await app.press("Save");
    await app.press("Edit post");
    await app.type("Package", " jive-connector-github ");
    await app.press("Save");
    expect(servers.callsOf("feedback:editPost")).toEqual([
      { sessionToken: TOKEN, postId: "post1", title: "Faster", body: POST.body },
      { sessionToken: TOKEN, postId: "post1", title: "Faster sign-in", body: POST.body, packageName: "jive-connector-github" },
    ]);
    await app.close();
  });

  describe("more pages", () => {
    const posts = (from: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({ ...THEIRS, postId: `p${from + index}`, title: `Post ${from + index}` }));
    /** As text, since a saved copy is named by it. */
    const cursorsAsked = () => servers.asked.filter(({ name }) => name === "feedback:listPosts").map(({ args }) => JSON.stringify(args));

    test("are read one after another, and each keeps the ones before it", async () => {
      servers.answerWith("feedback:listPosts", ({ paginationOpts }) =>
        JSON.stringify(paginationOpts).includes(`"cursor":"two"`)
          ? { page: posts(3, 1), isDone: true, continueCursor: "end" }
          : { page: posts(1, 2), isDone: false, continueCursor: "two" },
      );
      const app = await openFeedback();
      await walk(app, [
        ["the first page", nothing],
        ["both pages", () => app.press("More")],
      ]);
      expect(cursorsAsked()).toMatchSnapshot("what was asked for");
    });

    test("one that grew too long is read in two halves", async () => {
      servers.answerWith("feedback:listPosts", ({ paginationOpts }) => {
        const asked = JSON.stringify(paginationOpts);
        if (asked.includes(`"cursor":"half"`)) return { page: posts(2, 1), isDone: true, continueCursor: "end" };
        if (asked.includes(`"endCursor":"half"`)) return { page: posts(1, 1), isDone: false, continueCursor: "half" };
        return { page: posts(1, 2), isDone: true, continueCursor: "end", splitCursor: "half", pageStatus: "SplitRequired" };
      });
      const app = await openFeedback();
      await walk(app, [["both halves", nothing]]);
      expect(cursorsAsked()).toMatchSnapshot("what was asked for");
    });

    test("a cursor the server no longer takes starts the reading over", async () => {
      let taken = false;
      servers.answerWith("feedback:listPosts", ({ paginationOpts }) => {
        if (JSON.stringify(paginationOpts).includes(`"id":0`)) {
          taken = true;
          return new ConvexError({ isConvexSystemError: true, paginationError: "InvalidCursor" });
        }
        return page([POST]);
      });
      const app = await openFeedback();
      await walk(app, [["read again", nothing]]);
      expect(taken).toBe(true);
      expect(cursorsAsked()).toMatchSnapshot("what was asked for");
    });
  });

  test("says when the posts, or the comments, can't be read", async () => {
    servers.answer("feedback:listPosts", page([POST]));
    servers.fail("feedback:listComments", new TypeError("Network request failed"));
    const app = await openFeedback();
    await walk(app, [
      ["no comments to read", () => app.press("Comments")],
      [
        "no posts to read",
        async () => {
          servers.fail("feedback:listPosts", new TypeError("Network request failed"));
          await app.settle();
        },
      ],
    ]);
  });

  test("waits for the posts", async () => {
    const app = await openFeedback();
    await walk(app, [["waiting", nothing]]);
  });
});
