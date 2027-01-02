import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { Option } from "effect";
import { ConvexError } from "../convex/functions";
import { ABSENT } from "../testDoubles/absent";
import { openApp, opened, resetApp, servers, TOKEN, type DrawnApp } from "../testDoubles/drawnApp";
import { keystore } from "../testDoubles/phone";
import { nothing, refusing, unanswered, unreachable, walk } from "../testDoubles/walk";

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
      { name: "feedback:createComment", args: { sessionToken: TOKEN, attemptId: expect.any(String), postId: "post1", body: "Me too" } },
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
    const sent = { sessionToken: TOKEN, attemptId: expect.any(String), section: "platform", title: "Dark mode", body: "Please" };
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
      { sessionToken: TOKEN, attemptId: expect.any(String), section: "workflows", title: "Odd", body: "It is", packageName: "jive-workflow-odd" },
    ]);
  });

  describe("whose answer was lost", () => {
    const POST_AGAIN = "Jive’s server didn’t confirm this in time. It may still have gone through. Try again without changing it: it won’t be posted twice.";
    const idsOf = (name: string) => servers.callsOf(name).map(({ attemptId }) => attemptId);
    /** The server posts each attempt once, and none of its answers arrives until `answer`. */
    const postLosing = (name: string) => {
      const posted = new Set<unknown>();
      const post = () => {
        for (const id of idsOf(name).slice(-1)) posted.add(id);
      };
      servers.reply(name, () => {
        post();
        return unanswered(name)();
      });
      return {
        posted,
        answer: () => {
          servers.reply(name, async () => {
            post();
            return "made";
          });
        },
      };
    };
    const writePost = async (app: DrawnApp, title: string) => {
      await app.press("New post");
      await app.type("Title", title);
      await app.type("Post", "Please");
    };

    test("a post is made once when it is sent again, and the next one is another", async () => {
      servers.answer("feedback:listPosts", page([]));
      const server = postLosing("feedback:createPost");
      const app = await openFeedback();
      await writePost(app, "Dark mode");
      await app.press("Post");
      expect(app.texts()).toContain(POST_AGAIN);
      server.answer();
      await app.press("Post");
      expect(app.pressable()).toContain("New post");
      expect(server.posted.size).toBe(1);
      await writePost(app, "Dark mode");
      await app.press("Post");
      expect(idsOf("feedback:createPost")).toHaveLength(3);
      expect(server.posted.size).toBe(2);
      expect(Option.fromUndefinedOr(keystore.get("jive.session.token"))).toEqual(Option.some(TOKEN));
      await app.close();
    });

    test("a comment is made once when it is sent again, and the same words on another post are another", async () => {
      servers.answer("feedback:listPosts", page([POST, THEIRS]));
      servers.answer("feedback:listComments", page([]));
      const server = postLosing("feedback:createComment");
      const app = await openFeedback();
      const writeComment = async () => {
        await app.press("Add comment");
        await app.type("Comment", "Me too");
        await app.press("Comment");
      };
      await app.press("Comments");
      await writeComment();
      expect(app.texts()).toContain(POST_AGAIN);
      server.answer();
      await app.press("Comment");
      expect(server.posted.size).toBe(1);
      await app.pressLast("Comments");
      await writeComment();
      expect(servers.callsOf("feedback:createComment").map(({ postId }) => postId)).toEqual(["post1", "post1", "post2"]);
      expect(server.posted.size).toBe(2);
      await app.close();
    });

    test("changed text or another package has an id of its own, and the first text keeps its first", async () => {
      servers.answer("feedback:listPosts", page([]));
      postLosing("feedback:createPost");
      const app = await openFeedback();
      await app.press("Connectors");
      await writePost(app, "Dark mode");
      await app.press("Post");
      await app.type("Post", "Please do");
      await app.press("Post");
      await app.type("Package", "jive-connector-npm");
      await app.press("Post");
      await app.type("Package", "");
      await app.type("Post", "Please");
      await app.press("Post");
      const ids = idsOf("feedback:createPost");
      expect(new Set(ids).size).toBe(3);
      expect(ids.slice(3)).toEqual(ids.slice(0, 1));
      await app.close();
    });

    test("the same text in another section, or written again after it was given up, has an id of its own", async () => {
      servers.answer("feedback:listPosts", page([]));
      postLosing("feedback:createPost");
      const app = await openFeedback();
      await writePost(app, "Dark mode");
      await app.press("Post");
      await app.press("Cancel");
      await writePost(app, "Dark mode");
      await app.press("Post");
      await app.press("Connectors");
      await writePost(app, "Dark mode");
      await app.press("Post");
      expect(servers.callsOf("feedback:createPost").map(({ section }) => section)).toEqual(["platform", "platform", "connectors"]);
      expect(new Set(idsOf("feedback:createPost")).size).toBe(3);
      await app.close();
    });

    test("a second tap while it is being sent sends nothing", async () => {
      servers.answer("feedback:listPosts", page([]));
      postLosing("feedback:createPost");
      const app = await openFeedback();
      await writePost(app, "Dark mode");
      await app.pressTwice("Post");
      expect(idsOf("feedback:createPost")).toHaveLength(1);
      await app.close();
    });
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

  const INDEXED = [
    { name: "jive-abstract-app-expo", kind: "abstraction" },
    { name: "jive-abstract-library", kind: "abstraction" },
    { name: "jive-connector-github", kind: "connector" },
    { name: "jive-connector-npm", kind: "connector" },
  ].map((entry) => ({ ...entry, firstSeenAt: 1, npmUrl: "https://example.com" }));
  const listIndexed = () => servers.answerWith("packageIndex:list", ({ kind }) => INDEXED.filter((entry) => entry.kind === kind));
  /** What Jive's package index was asked for, in order. */
  const indexAsked = () => servers.asked.filter(({ name }) => name === "packageIndex:list").map(({ args }) => args);

  describe.each([
    { tab: "Connectors", section: "connectors", kind: "connector", named: "jive-connector-npm", other: "jive-connector-github" },
    { tab: "Abstractions", section: "abstractions", kind: "abstraction", named: "jive-abstract-library", other: "jive-abstract-app-expo" },
  ])("a post's package under $tab", ({ tab, section, kind, named, other }) => {
    const openSection = async () => {
      const app = await openFeedback();
      await app.press(tab);
      return app;
    };
    const listPost = (packageName: string) => servers.answer("feedback:listPosts", page([{ ...POST, section, packageName }]));
    const sentEdit = { sessionToken: TOKEN, postId: "post1", title: POST.title, body: POST.body };

    test("is chosen from the public ones of its kind", async () => {
      servers.answer("feedback:listPosts", page([]));
      servers.reply("feedback:createPost", async () => "post3");
      listIndexed();
      const app = await openSection();
      await app.press("New post");
      await app.press("Package");
      expect(app.pressable().filter((name) => name === "None" || name.startsWith("jive-"))).toEqual(["None", other, named]);
      await app.press(named);
      await app.type("Title", "Odd");
      await app.type("Post", "It is");
      await app.press("Post");
      expect(servers.callsOf("feedback:createPost")).toEqual([
        { sessionToken: TOKEN, attemptId: expect.any(String), section, title: "Odd", body: "It is", packageName: named },
      ]);
      await app.close();
    });

    test("is changed and cleared from the same list", async () => {
      listPost(named);
      servers.reply("feedback:editPost", async () => ABSENT);
      listIndexed();
      const app = await openSection();
      await app.press("Edit post");
      await app.press(named);
      await app.press(other);
      await app.press("Save");
      await app.press("Edit post");
      await app.press(named);
      await app.press("None");
      await app.press("Save");
      expect(servers.callsOf("feedback:editPost")).toEqual([
        { ...sentEdit, packageName: other },
        { ...sentEdit, packageName: ABSENT },
      ]);
      await app.close();
    });

    test("is still shown and kept once the list no longer has it", async () => {
      const gone = named + "-gone";
      listPost(gone);
      servers.reply("feedback:editPost", async () => ABSENT);
      listIndexed();
      const app = await openSection();
      await app.press("Edit post");
      expect(app.pressable()).toContain(gone);
      await app.type("Title", "Faster");
      await app.press("Save");
      expect(servers.callsOf("feedback:editPost")).toEqual([{ ...sentEdit, title: "Faster" }]);
      await app.close();
    });

    test("is typed while the list can't be loaded", async () => {
      servers.answer("feedback:listPosts", page([]));
      servers.reply("feedback:createPost", async () => "post3");
      servers.fail("packageIndex:list", new TypeError("Network request failed"));
      const app = await openSection();
      await app.press("New post");
      await app.type("Package", named);
      await app.type("Title", "Odd");
      await app.type("Post", "It is");
      await app.press("Post");
      expect(indexAsked()).toContainEqual({ kind });
      expect(servers.callsOf("feedback:createPost")).toMatchObject([{ section, packageName: named }]);
      await app.close();
    });
  });

  test("a platform post names no package, and the index is asked only for the section on screen", async () => {
    servers.answer("feedback:listPosts", page([]));
    listIndexed();
    const app = await openFeedback();
    await app.press("New post");
    expect(app.page()).not.toContain(`"aria-label":"Package"`);
    await app.pressLast("Workflows");
    expect(indexAsked()).toEqual([]);
    await app.press("Connectors");
    expect(indexAsked()).toEqual([{ kind: "connector" }]);
    await app.press("Abstractions");
    expect(indexAsked()).toEqual([{ kind: "connector" }, { kind: "abstraction" }]);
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
