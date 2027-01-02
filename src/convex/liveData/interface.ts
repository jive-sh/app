import { Context, Duration, type Effect, type Option } from "effect";

import type { LiveRead } from "../liveRead";
import type { LiveCall, LiveServer } from "../liveServer";
import type { CopyName, Owner } from "./savedCopies/interface";

export interface LiveRequest extends LiveCall {
  readonly server: LiveServer;
  /** Whether its answer is kept after its last component leaves, and saved on the device. */
  readonly cache: boolean;
}

/** One query and its arguments, shared by every component that reads it. React reads and subscribes synchronously. */
export interface LiveQuery {
  read(): LiveRead<unknown>;
  /** Keeps the query live and calls `changed` with each new answer, until stopped. */
  subscribe(changed: () => void): () => void;
}

/** An answer read once, and when it was read. */
export interface KeptAnswer {
  readonly data: unknown;
  readonly readAt: number;
}

/**
 * A query read once while a component shows it, for an answer too large to read again on every change. It is kept and
 * saved like a live query's, with when it was read, so the next launch shows it at once. It is read again only when a
 * component mounts it anew or asks, and shows its last answer until the new one arrives.
 */
export interface OnceQuery {
  read(): LiveRead<KeptAnswer>;
  /** Whether a read of it is under way. */
  isReading(): boolean;
  /** Reads it if it isn't read yet, and calls `changed` with each change to it, until stopped. */
  subscribe(changed: () => void): () => void;
  readAgain(): void;
}

/**
 * The only code that follows a server's queries for a component. Each query and its arguments has one subscription and
 * one copy: its last answer. A component gets the copy at once, and each new answer replaces it.
 */
export interface ILiveData {
  query(request: LiveRequest): Effect.fn.Return<LiveQuery>;
  /** The same, read once instead of followed. */
  readOnce(request: LiveRequest): Effect.fn.Return<OnceQuery>;
  /** Keeps and saves copies for this session's account. Another session's copies are deleted first. */
  openSession(session: { readonly token: string; readonly owner: Owner }): Effect.fn.Return<void>;
  /** Opens the copies an earlier launch saved, before any server has answered, and names their account. */
  resumeSession(session: { readonly token: string }): Effect.fn.Return<Option.Option<Owner>>;
  getSavedAnswer(name: CopyName): Effect.fn.Return<Option.Option<unknown>>;
  /** Deletes every copy, in memory and on the device, and ends every subscription. False when some may still be on the device. */
  forget(): Effect.fn.Return<boolean>;
  /** Every server with a copy here, in memory or saved, those of earlier launches included. */
  getServers(): Effect.fn.Return<ReadonlySet<string>>;
  /** Deletes the copies of a server the account may no longer read. */
  forgetServer(server: string): Effect.fn.Return<void>;
  /** Deletes all saved copies of a server on disk and drops unread in-memory entries, keeping active failed reads visible. */
  forgetServerCopies(server: string): Effect.fn.Return<void>;
  /** Deletes the copies no component reads now, so the next one starts from the server's answer. */
  forgetUnread(): Effect.fn.Return<void>;
  /** Changes with each `forget`, after which a component asks for its queries again. */
  generation(): number;
  onForgotten(listener: () => void): () => void;
}
export class LiveData extends Context.Service<LiveData, ILiveData>()("LiveData") {}

/** Hears what servers answer as they answer it, never a saved copy, for what an answer means beyond its own query. */
export interface IAnswerListener {
  answered(answer: { readonly server: string; readonly query: string; readonly data: unknown }): Effect.fn.Return<void>;
  failed(failure: { readonly server: string; readonly error: Error; readonly args: LiveCall["args"] }): Effect.fn.Return<void>;
}
export class AnswerListener extends Context.Service<AnswerListener, IAnswerListener>()("AnswerListener") {}

/** How long a query stays live after its last component leaves, so coming back finds it current. Its copy stays. */
export const SubscriptionLinger = Context.Reference<Duration.Duration>("SubscriptionLinger", { defaultValue: () => Duration.minutes(5) });
