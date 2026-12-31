import { mock } from "bun:test";
import { api } from "@jive-sh/server-client";
import { Effect, Option, Predicate, Queue, Stream } from "effect";
import { act, createElement, isValidElement, useLayoutEffect, useRef, type ReactElement } from "react";
import type { Root } from "react-dom/client";
import { classifyConvexError } from "../convex/errors";
import { getFunctionName } from "../convex/functions";
import { Answer, type LiveCall, type LiveServer } from "../convex/liveServer";
import { ABSENT, orAbsent } from "./absent";
import packageJson from "../../package.json";
import { createContainer, FakeElement, isElement, type FakeNode } from "./fakeDom";
import { keystore, resetPhone } from "./phone";

/**
 * The whole Android app, drawn without a phone: its own code from the root down, over the phone's native modules
 * (`phone.ts`), with Tamagui's components drawn as plain boxes that keep the props they are given, and every Convex server
 * played here. A test presses what a person would and reads what is shown.
 */

type Props = Readonly<Record<string, unknown>>;

/** A component drawn as an element named after it, which keeps the props it was last drawn with. */
const box = (name: string) => {
  const Box = ({ children, ref, ...props }: Props) => {
    const drawn = useRef<unknown>(ABSENT);
    useLayoutEffect(() => {
      if (drawn.current instanceof FakeElement) drawn.current.props = props;
      if (Predicate.isFunction(ref)) Reflect.apply(ref, {}, [orAbsent(Option.none())]);
    });
    const keep = (element: unknown) => {
      drawn.current = element;
    };
    return createElement("app-" + name, { ref: keep, children });
  };
  return Box;
};
type BoxComponent = (props: Props) => ReactElement;
/** As Tamagui does: a prop that is given as undefined leaves the default. */
const styled = (Base: BoxComponent, defaults: Props) => (props: Props) =>
  createElement(Base, {
    ...defaults,
    ...Object.fromEntries(Object.entries(props).filter(([name, value]) => !(name in defaults) || Option.isSome(Option.fromUndefinedOr(value)))),
  });
const provider = ({ children }: Props) => createElement("app-provider", { children });

const Checkbox = Object.assign(box("checkbox"), { Indicator: box("indicator") });
await mock.module("../theme/tamagui", () => ({
  CoreText: box("text"),
  FontLanguage: provider,
  TamaguiProvider: provider,
  Theme: box("theme"),
  createTamagui: (config: unknown) => config,
  styled,
  Image: box("image"),
  ScrollView: box("scroll"),
  Spinner: box("spinner"),
  XStack: box("x"),
  YStack: box("y"),
  Button: box("button"),
  Checkbox,
  Input: box("input"),
  Label: box("label"),
}));
await mock.module("@tamagui/config/v6", () => ({
  defaultConfig: { themes: { light: {}, dark: {} }, fonts: { body: { family: "System", weight: {} } }, settings: {} },
}));

/** The phone's screen, in its own pixels. */
const PHONE_SCREEN = { width: 412, height: 915 };
export const screen = { ...PHONE_SCREEN };

const nothingToRemove = { remove() {} };
/** What the app runs on, read each time a page is drawn. */
export const platform = { OS: "android" };
/** The addresses the app opened, and the texts it copied. */
export const opened: Array<string> = [];
/** Whether the phone opens anything outside the app. */
export const links = { canOpen: true };
const openURL = async (url: string) => {
  if (!links.canOpen) throw new Error("Nothing opens " + url);
  opened.push(url);
};
const appStateListeners = new Set<(state: string) => void>();
/** The person leaves the app and comes back to it. */
export const returnToApp = (): Promise<void> =>
  act(async () => {
    for (const state of ["background", "active"]) for (const listener of appStateListeners) listener(state);
  });
await mock.module("react-native", () => ({
  AccessibilityInfo: { addEventListener: () => nothingToRemove, isScreenReaderEnabled: async () => false },
  AppState: {
    currentState: "active",
    addEventListener(_: string, listener: (state: string) => void) {
      appStateListeners.add(listener);
      return {
        remove: () => {
          appStateListeners.delete(listener);
        },
      };
    },
  },
  BackHandler: { addEventListener: () => nothingToRemove },
  Clipboard: { setString: (text: string) => opened.push("copied " + text) },
  Keyboard: { addListener: () => nothingToRemove },
  Linking: { openURL, openSettings: () => openURL("the app's settings") },
  Platform: platform,
  StatusBar: Object.assign(box("statusbar"), { currentHeight: 24 }),
  TextInput: { State: { currentlyFocusedInput: () => ABSENT } },
  UIManager: { hasViewManagerConfig: () => false },
  View: box("view"),
  requireNativeComponent: () => box("native"),
  Appearance: { getColorScheme: () => "light", addChangeListener: () => nothingToRemove },
  useWindowDimensions: () => ({ ...screen, scale: 2, fontScale: 1 }),
}));

/** The link Android opened the app with, and the notification the person tapped. */
export const arrival = { maybeUrl: Option.none<string>(), maybeResponse: Option.none<object>() };
await mock.module("expo-linking", () => ({
  addEventListener: () => nothingToRemove,
  clearInitialURL() {},
  openURL,
  getLinkingURL: () => orAbsent(arrival.maybeUrl),
  useLinkingURL: () => orAbsent(arrival.maybeUrl),
}));
await mock.module("expo-notifications", () => ({
  AndroidImportance: { MAX: 7 },
  setNotificationHandler() {},
  setNotificationChannelAsync: async () => {},
  requestPermissionsAsync: async () => ({ granted: false }),
  getPermissionsAsync: async () => ({ granted: false }),
  useLastNotificationResponse: () => orAbsent(arrival.maybeResponse),
}));

const FIREFOX = "org.mozilla.firefox";
/**
 * Firefox on the phone: the version Android reports for it, whether Android lists it as opening Custom Tabs, and what
 * a check of its version waits for before it answers what it read.
 */
export const firefox = { maybeVersion: Option.some("143.0.1"), opensTabs: true, maybeHeld: Option.none<Promise<void>>(), checkFails: false };
await mock.module("../../modules/installed-app-version", () => ({
  MIN_FIREFOX_PASSKEY_MAJOR: 143,
  getInstalledAppVersion: async (packageName: string) => {
    const maybeVersion = packageName === FIREFOX ? firefox.maybeVersion : Option.none();
    if (Option.isSome(firefox.maybeHeld)) await firefox.maybeHeld.value;
    // As a build without the module's native half does: it can't say, which isn't saying Firefox is missing.
    if (firefox.checkFails) throw new Error("Cannot find native module 'InstalledAppVersion'");
    return maybeVersion;
  },
  parseMajorVersion: (versionName: string) => Option.liftPredicate(Number.parseInt(versionName, 10), Number.isInteger),
}));
/**
 * A page opened inside the app is listed as the browser it opened in and its address: "in the app" when none was named,
 * and the browser's package, saying so when it opened in a task of its own, when one was.
 */
await mock.module("expo-web-browser", () => ({
  getCustomTabsSupportingBrowsersAsync: async () => ({
    browserPackages: ["com.android.chrome"],
    servicePackages: firefox.opensTabs ? ["com.android.chrome", FIREFOX] : ["com.android.chrome"],
  }),
  openBrowserAsync: async (url: string, ...options: ReadonlyArray<{ readonly browserPackage: string; readonly createTask: boolean }>) => {
    if (!links.canOpen) throw new Error("Nothing opens " + url);
    const browser = Option.match(Option.fromUndefinedOr(options[0]), {
      onNone: () => "in the app",
      onSome: ({ browserPackage, createTask }) => (createTask ? `${browserPackage} in a task of its own` : browserPackage),
    });
    opened.push(`${browser}: ${url}`);
    return { type: "opened" };
  },
}));
const DiagramBox = box("diagram");
/** What the app called in the diagrams' webviews. */
export const diagramCalls: Array<string> = [];
const webview = {
  dismiss: () => {
    diagramCalls.push("dismiss");
  },
  pan: (dx: number, dy: number) => {
    diagramCalls.push(`pan ${dx} ${dy}`);
  },
};
/**
 * The diagram, without what says that there is nothing: no other graphs, no diagram beside it, and no server to ask a
 * token for. As Expo does, it gives its functions only to a ref object that is still empty.
 */
const Diagram = ({ ref, compare, isPanShared, onPan, getOrgSessionToken, ...props }: Props) => {
  if (Predicate.hasProperty(ref, "current") && Option.isNone(Option.fromNullishOr(ref.current))) Reflect.set(ref, "current", webview);
  const comparison = Predicate.isObject(compare)
    ? Object.entries(compare).filter(([name, value]) => name !== "otherGraphs" || JSON.stringify(value) !== "{}")
    : [];
  return createElement(DiagramBox, {
    ...props,
    ...(comparison.length === 0 ? {} : { compare: Object.fromEntries(comparison) }),
    ...(isPanShared === false ? {} : { onPan }),
    ...("server" in props ? { getOrgSessionToken } : {}),
  });
};
await mock.module("../workflowDiagram/WorkflowDiagramDom", () => ({ default: Diagram }));

const ofServer = (server: string, name: string): string => server + " " + name;
interface Follower {
  readonly server: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly give: (answer: Answer) => void;
}

/** Every Convex server, by the function's name, whichever server is asked. */
export class PlayedServers {
  readonly calls: Array<{ readonly name: string; readonly args: Readonly<Record<string, unknown>> }> = [];
  /** What queries were asked for, in the order they were first followed. */
  readonly asked: Array<{ readonly name: string; readonly args: Readonly<Record<string, unknown>> }> = [];
  /** The one-time calls to organizations' servers, with the address each went to. */
  readonly sent: Array<{ readonly url: string; readonly name: string; readonly args: Readonly<Record<string, unknown>> }> = [];
  private readonly answers = new Map<string, (args: Readonly<Record<string, unknown>>) => Answer>();
  private readonly replies = new Map<string, () => Promise<unknown>>();
  private readonly followers = new Set<Follower>();

  /** What a query answers, now and to whoever follows it. */
  answer(name: string, data: unknown): void {
    this.give(name, () => Answer.Answered({ data }));
  }
  /** What one server, such as `organization:studio`, makes of a query, whatever the others do. */
  answerFrom({ server, name, answer }: { readonly server: string; readonly name: string; readonly answer: Answer }): void {
    this.answers.set(ofServer(server, name), () => answer);
    for (const follower of this.followers) if (follower.server === server && follower.name === name) follower.give(answer);
  }
  /** What `server` answers `name`: its own answer when it has one, and otherwise every server's. */
  private getAnswer(server: string, name: string) {
    return Option.orElse(Option.fromUndefinedOr(this.answers.get(ofServer(server, name))), () => Option.fromUndefinedOr(this.answers.get(name)));
  }
  /** What a query answers to what it is asked with. An error it gives is how the query failed. */
  answerWith(name: string, answer: (args: Readonly<Record<string, unknown>>) => unknown): void {
    this.give(name, (args) => {
      const data = answer(args);
      return data instanceof Error ? Answer.Failed({ error: data }) : Answer.Answered({ data });
    });
  }
  fail(name: string, error: Error): void {
    this.give(name, () => Answer.Failed({ error }));
  }
  private give(name: string, answer: (args: Readonly<Record<string, unknown>>) => Answer): void {
    this.answers.set(name, answer);
    for (const follower of this.followers) {
      if (follower.name === name && !this.answers.has(ofServer(follower.server, name))) follower.give(answer(follower.args));
    }
  }
  /** Leaves a query unanswered, for who follows it from now on. */
  forget(name: string): void {
    this.answers.delete(name);
  }
  /** What a mutation or an action comes to. */
  reply(name: string, answer: () => Promise<unknown>): void {
    this.replies.set(name, answer);
  }
  /** What `name` was called with, call by call. */
  callsOf(name: string): ReadonlyArray<Readonly<Record<string, unknown>>> {
    return this.calls.filter((call) => call.name === name).map(({ args }) => args);
  }
  reset(): void {
    this.calls.length = 0;
    this.asked.length = 0;
    this.sent.length = 0;
    this.answers.clear();
    this.replies.clear();
  }

  readonly call = async (reference: Parameters<typeof getFunctionName>[0], args: Readonly<Record<string, unknown>>): Promise<unknown> => {
    const name = getFunctionName(reference);
    this.calls.push({ name, args });
    return await Option.getOrThrowWith(Option.fromUndefinedOr(this.replies.get(name)), () => new Error("Nothing plays " + name))();
  };
  private readonly readFrom = async (server: string, name: string, args: Readonly<Record<string, unknown>>): Promise<unknown> => {
    const answer = Option.getOrThrowWith(this.getAnswer(server, name), () => new Error("Nothing plays " + name))(args);
    if (answer._tag === "Answered") return answer.data;
    if (answer._tag === "Interrupted") throw new Error(name + " was interrupted");
    throw answer.error;
  };
  readonly read = (reference: Parameters<typeof getFunctionName>[0], args: Readonly<Record<string, unknown>>): Promise<unknown> =>
    this.readFrom("jive", getFunctionName(reference), args);
  /**
   * One-time calls to the organization's server at `url`. `reply` says what a query answers here alone, for a server that
   * has something newer than its live answer. Failures are named as the app's own calls name them.
   */
  readonly oneTimeCallsTo = ({ server, url }: { readonly server: string; readonly url: string }) => {
    const send = (call: () => Promise<unknown>) => Effect.tryPromise({ try: call, catch: (cause) => classifyConvexError(server, cause) });
    const change = (reference: Parameters<typeof getFunctionName>[0], args: Readonly<Record<string, unknown>>) =>
      send(async () => {
        this.sent.push({ url, name: getFunctionName(reference), args });
        return await this.call(reference, args);
      });
    return {
      query: (reference: Parameters<typeof getFunctionName>[0], args: Readonly<Record<string, unknown>>) =>
        send(async () => {
          const name = getFunctionName(reference);
          this.sent.push({ url, name, args });
          const maybeReply = Option.fromUndefinedOr(this.replies.get(name));
          return Option.isSome(maybeReply) ? await maybeReply.value() : await this.readFrom(server, name, args);
        }),
      mutation: change,
      action: change,
    };
  };
  follow(name: string): LiveServer {
    return {
      name,
      answers: ({ query, args }: LiveCall) =>
        Stream.callback((queue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const follower = {
                server: name,
                name: getFunctionName(query),
                args,
                give: (answer: Answer) => {
                  Queue.offerUnsafe(queue, answer);
                },
              };
              this.followers.add(follower);
              this.asked.push({ name: follower.name, args });
              const maybeAnswer = this.getAnswer(name, follower.name);
              if (Option.isSome(maybeAnswer)) follower.give(maybeAnswer.value(args));
              return follower;
            }),
            (follower) =>
              Effect.sync(() => {
                this.followers.delete(follower);
              }),
          ),
        ),
    };
  }
}
export const servers = new PlayedServers();

await mock.module("../convex/coreServer", () => ({
  JIVE: "jive",
  coreServer: servers.follow("jive"),
  coreCalls: { query: servers.read, mutation: servers.call, action: servers.call },
  mutateShowing: ({ mutation, args }: { readonly mutation: Parameters<typeof getFunctionName>[0]; readonly args: Readonly<Record<string, unknown>> }) =>
    servers.call(mutation, args),
}));
await mock.module("../convex/signedInServers/signedInServer", () => ({
  makeSignedInServer: ({ name }: { readonly name: string }) =>
    Effect.succeed({
      ...servers.follow(name),
      *mutation(reference: Parameters<typeof getFunctionName>[0], args: Readonly<Record<string, unknown>>) {
        return yield* Effect.promise(() => servers.call(reference, args));
      },
      *action(reference: Parameters<typeof getFunctionName>[0], args: Readonly<Record<string, unknown>>) {
        return yield* Effect.promise(() => servers.call(reference, args));
      },
      *reconnect() {},
      *close() {},
    }),
}));
await mock.module("../convex/oneTimeCalls", () => ({ createOneTimeCalls: servers.oneTimeCallsTo }));

/** The addresses the app fetched. Each answers that all is well unless `sites` says otherwise, and nothing leaves this process. */
export const fetched: Array<string> = [];
export const sites = new Map<string, () => Response>();
Object.assign(globalThis, {
  fetch: async (address: unknown) => {
    fetched.push(String(address));
    return Option.getOrElse(Option.fromUndefinedOr(sites.get(String(address))), () => () => new Response("{}"))();
  },
});

// React's client looks for a window as it draws, and never for its document here.
const window = { addEventListener() {}, removeEventListener() {}, location: { href: "https://jive.sh/", origin: "https://jive.sh" } };
const { createRoot } = await import("react-dom/client");
Object.assign(globalThis, { window, IS_REACT_ACT_ENVIRONMENT: true });
const { default: App } = await import("../App");
const { endSession, onSessionEnded: _, ...sessionState } = await import("../sessionState");

export const ACCOUNT = { username: "amber-river-stone", createdAt: 7, passkeys: [{ credentialId: "one", createdAt: 7 }] };
export const TOKEN = "first";
const SESSION_MS = 60 * 60_000;

/** What a component was given, as text: functions by their being there, and an element by what it was given itself. */
const describeValue = (value: unknown): unknown => (Predicate.isFunction(value) ? "ƒ" : isValidElement(value) ? { [String(value.type)]: value.props } : value);
/** Every prop, in the order of their names. */
const describeProps = (props: Props): string => {
  const shown = Object.entries(props)
    .filter(([, value]) => Option.isSome(Option.fromUndefinedOr(value)))
    .map(([name, value]): readonly [string, unknown] => [name, describeValue(value)])
    .sort(([left], [right]) => (left < right ? -1 : 1));
  return shown.length === 0 ? "" : " " + JSON.stringify(Object.fromEntries(shown));
};
const describeNode = (node: FakeNode, depth: number): ReadonlyArray<string> => {
  const indent = "  ".repeat(depth);
  // The version changes with every release.
  if (!(node instanceof FakeElement)) return [indent + JSON.stringify(node.nodeValue).replace(packageJson.version, "0.0.0")];
  return [indent + node.nodeName.replace("app-", "") + describeProps(node.props), ...node.childNodes.flatMap((child) => describeNode(child, depth + 1))];
};
const elementsIn = (element: FakeElement): ReadonlyArray<FakeElement> => [
  element,
  ...element.childNodes.flatMap((child) => (child instanceof FakeElement ? elementsIn(child) : [])),
];

export interface DrawnApp {
  /** Every element with its props, and every text, as drawn now. */
  tree(): string;
  /** The same for what scrolls between the header and the tabs, which is the page itself. */
  page(): string;
  /** Every text that is drawn now, in order. */
  texts(): ReadonlyArray<string>;
  /** The names of what can be pressed now. */
  pressable(): ReadonlyArray<string>;
  press(name: string): Promise<void>;
  /** Presses it twice before the page is drawn again. */
  pressTwice(name: string): Promise<void>;
  /** Presses the last thing with this name, where the page has more than one. */
  pressLast(name: string): Promise<void>;
  type(field: string, text: string): Promise<void>;
  /** Ticks a checkbox. */
  tick(name: string): Promise<void>;
  /** What the last component of a kind, such as the diagram, tells the page by one of its props. */
  tell(kind: string, handler: string, ...args: ReadonlyArray<unknown>): Promise<void>;
  /** Waits for what the app is doing, such as an answer on its way. */
  settle(): Promise<void>;
  close(): Promise<void>;
}

const nameOf = (element: FakeElement): string => {
  const label = element.props["aria-label"];
  return typeof label === "string" ? label : element.textContent;
};

/** Opens the app as a phone does that is signed in, or signed out with `signedIn: false`. */
export async function openApp({ signedIn }: { readonly signedIn: boolean } = { signedIn: true }): Promise<DrawnApp> {
  if (signedIn) await sessionState.rememberSession(TOKEN, Date.now() + SESSION_MS);
  const container = createContainer();
  if (!isElement(container)) throw new Error("React has nowhere to draw");
  const root: Root = createRoot(container);
  const settle = async () => {
    for (let turn = 0; turn < 6; turn++) {
      await act(async () => {
        await Bun.sleep(4);
      });
    }
  };
  /** The handlers of everything with this name, first to last. */
  const handlersOf = (name: string, handler: string) => {
    const handlers = elementsIn(container)
      .filter((element) => nameOf(element) === name)
      .flatMap((element) => Option.toArray(Option.liftPredicate(Predicate.isFunction)(element.props[handler])));
    if (handlers.length === 0) throw new Error(`Nothing named ${name} takes ${handler}. There is: ${pressable().join(", ")}`);
    return handlers.map(
      (run) =>
        (...args: ReadonlyArray<unknown>): unknown =>
          Reflect.apply(run, {}, args),
    );
  };
  const actOn = async (handlers: ReadonlyArray<(...args: ReadonlyArray<unknown>) => unknown>, ...args: ReadonlyArray<unknown>) => {
    await act(async () => {
      for (const run of handlers) run(...args);
    });
    await settle();
  };
  const pressable = () =>
    elementsIn(container)
      .filter(({ props }) => Predicate.isFunction(props["onPress"]))
      .map(nameOf);
  await act(async () => {
    root.render(createElement(App));
  });
  await settle();
  return {
    tree: () => container.childNodes.flatMap((child) => describeNode(child, 0)).join("\n"),
    page: () => {
      const [page = container] = elementsIn(container).filter(({ nodeName }) => nodeName === "app-scroll");
      return describeNode(page, 0).join("\n");
    },
    texts: () =>
      elementsIn(container).flatMap((element) => element.childNodes.filter((child) => !(child instanceof FakeElement)).map(({ nodeValue }) => nodeValue)),
    pressable,
    press: (name) => actOn(handlersOf(name, "onPress").slice(0, 1)),
    pressTwice: (name) => {
      const first = handlersOf(name, "onPress").slice(0, 1);
      return actOn([...first, ...first]);
    },
    pressLast: (name) => actOn(handlersOf(name, "onPress").slice(-1)),
    type: (field, text) => actOn(handlersOf(field, "onChangeText").slice(0, 1), text),
    tell: (kind, handler, ...args) =>
      actOn(
        elementsIn(container)
          .filter(({ nodeName }) => nodeName === "app-" + kind)
          .flatMap((element) => Option.toArray(Option.liftPredicate(Predicate.isFunction)(element.props[handler])))
          .slice(-1)
          .map(
            (run) =>
              (...given: ReadonlyArray<unknown>): unknown =>
                Reflect.apply(run, {}, given),
          ),
        ...args,
      ),
    tick: (name) => actOn(handlersOf(name, "onCheckedChange").slice(0, 1), true),
    settle,
    async close() {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

/** Before each test: signed out, no server says anything but who is signed in, and nothing opened the app. */
export async function resetApp(): Promise<void> {
  await endSession(TOKEN);
  resetPhone();
  keystore.clear();
  servers.reset();
  Object.assign(screen, PHONE_SCREEN);
  opened.length = 0;
  diagramCalls.length = 0;
  fetched.length = 0;
  sites.clear();
  platform.OS = "android";
  links.canOpen = true;
  Object.assign(firefox, { maybeVersion: Option.some("143.0.1"), opensTabs: true, maybeHeld: Option.none(), checkFails: false });
  arrival.maybeUrl = Option.none();
  arrival.maybeResponse = Option.none();
  const sessionExpiresAt = Date.now() + SESSION_MS;
  servers.answer(getFunctionName(api.accounts.me), { ...ACCOUNT, sessionExpiresAt });
  servers.answer(getFunctionName(api.accounts.preferences), {});
  servers.reply(getFunctionName(api.sessions.renew), async () => ({ username: ACCOUNT.username, sessionExpiresAt }));
}
