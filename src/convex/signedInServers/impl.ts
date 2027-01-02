import { Effect, Layer, Option } from "effect";
import { CONNECTION_ANSWER_LIMITS } from "../answerLimits";
import { ServerAccess, serverNameOf, SignedInServers, type ServerAddress, type IServerAccess, type ISignedInServers, type SignedInServer } from "./interface";
import { makeSignedInServer } from "./signedInServer";

interface Known {
  readonly url: string;
  readonly server: SignedInServer;
}

class SignedInServersImpl implements ISignedInServers {
  private readonly known = new Map<string, Known>();

  constructor(private readonly access: IServerAccess) {}

  *get(address: ServerAddress) {
    const name = serverNameOf(address);
    // One address, however its last slash is written, so two readers never replace each other's connection.
    const url = address.url.replace(/\/+$/, "");
    const maybeKnown = Option.fromUndefinedOr(this.known.get(name));
    if (Option.isSome(maybeKnown)) {
      if (maybeKnown.value.url === url) return maybeKnown.value.server;
      yield* Effect.forkDetach(Effect.gen(() => maybeKnown.value.server.close()));
    }
    const server: SignedInServer = yield* makeSignedInServer({
      name,
      url,
      auth:
        address._tag === "Organization"
          ? {
              kind: "organization",
              session: () => this.access.organizationSession(address.organization),
            }
          : {
              kind: "billing",
              requestToken: () => this.access.requestBillingToken(),
              refused: () => this.access.refused(name),
            },
      limits: CONNECTION_ANSWER_LIMITS,
    });
    this.known.set(name, { url, server });
    return server;
  }

  *close(name: string) {
    const maybeKnown = Option.fromUndefinedOr(this.known.get(name));
    if (Option.isSome(maybeKnown)) yield* maybeKnown.value.server.close();
  }

  *closeAll() {
    const servers = [...this.known.values()];
    this.known.clear();
    yield* Effect.forEach(servers, ({ server }) => Effect.forkDetach(Effect.gen(() => server.close())), { discard: true });
  }
}

export const SignedInServersLive = Layer.effect(
  SignedInServers,
  Effect.gen(function* () {
    return new SignedInServersImpl(yield* ServerAccess);
  }),
);
