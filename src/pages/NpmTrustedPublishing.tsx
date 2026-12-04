import { useEffect, useRef, useState, type ReactNode } from "react";
import { Linking } from "react-native";
import { makeFunctionReference } from "convex/server";
import { useHoldRestart } from "../appUpdate";
import { onForeground } from "../foreground";
import { organizationServerOf, useOrganizationServerQuery } from "../organizationConnectorsData";
import type { Organization } from "../session";
import { ActionButton, Actions, ErrorText, Value } from "../theme/components";
import { Dim, RowName } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";

type Package = { packageName: string; repository: string; workflowFile: string; environment: string; verified: boolean };
type Active = { requestId: string; count: number; account: string; pollAfterMs: number };
type Pending = Active & ({ status: "waiting"; url: string } | { status: "working" });
type Reply = Pending | { status: "done" } | { status: "refused"; reason: string };
const list = makeFunctionReference<"query", Record<string, never>, Record<string, Package[]>>("npmTrust:list");
const start = makeFunctionReference<"action", { connectionId: string }, Reply>("npmTrust:start");
const poll = makeFunctionReference<"action", { connectionId: string; requestId: string }, Reply>("npmTrust:poll");
const cancel = makeFunctionReference<"action", { connectionId: string; requestId: string }, boolean>("npmTrust:cancel");

function npmUrl(value: string) {
  const url = new URL(value);
  if (url.origin !== "https://www.npmjs.com" || url.username || url.password || url.hash) throw new Error("npm approval could not be opened.");
  return url.href;
}

export function NpmTrustedPublishing({ organization, connectionId, children }: {
  organization: Organization;
  connectionId: string;
  children: ReactNode;
}) {
  const client = organizationServerOf(organization);
  const packages = useOrganizationServerQuery({ client, query: list, enabled: true });
  const [pending, setPending] = useState<Pending>();
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [problem, setProblem] = useState<string>();
  const busy = useRef(false);
  const closing = useRef(false);
  useHoldRestart(starting || pending !== undefined);

  const apply = (reply: Reply) => {
    if (reply.status === "waiting" || reply.status === "working") setPending(reply);
    else {
      setPending(undefined);
      setProblem(reply.status === "refused" ? reply.reason : undefined);
    }
  };

  useEffect(() => {
    if (client === undefined || pending === undefined || cancelling) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => { timer = setTimeout(() => void check(), pending.pollAfterMs); };
    const check = async () => {
      if (busy.current || !live || closing.current) return;
      busy.current = true;
      clearTimeout(timer);
      try {
        const reply = await client.action(poll, { connectionId, requestId: pending.requestId });
        if (live && !closing.current) apply(reply);
      } catch {
        if (live && !closing.current) wait();
      } finally {
        busy.current = false;
      }
    };
    wait();
    const stop = onForeground(() => void check());
    return () => { live = false; clearTimeout(timer); stop(); };
  }, [client, connectionId, pending, cancelling]);

  const begin = async () => {
    if (client === undefined || busy.current) return;
    busy.current = true;
    setStarting(true);
    setProblem(undefined);
    try {
      apply(await client.action(start, { connectionId }));
    } catch {
      setProblem("npm approval could not be started.");
    } finally {
      busy.current = false;
      setStarting(false);
    }
  };

  const stop = async () => {
    if (client === undefined || pending === undefined || closing.current) return;
    closing.current = true;
    setCancelling(true);
    try {
      if (await client.action(cancel, { connectionId, requestId: pending.requestId })) {
        setPending(undefined);
        setProblem(undefined);
      }
    } catch {
      setProblem("npm approval could not be cancelled.");
    } finally {
      closing.current = false;
      setCancelling(false);
    }
  };

  const error = problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>;
  if (pending !== undefined) {
    return <YStack px="4" py="3" gap="2">
      <RowName>Approve on npm</RowName>
      <XStack justify="space-between" gap="2"><Dim>Packages</Dim><Value>{pending.count}</Value></XStack>
      <XStack justify="space-between" gap="2"><Dim>Account</Dim><Value>{pending.account}</Value></XStack>
      <Actions>
        <ActionButton emphasis="primary" size="small" disabled={pending.status !== "waiting" || cancelling} onPress={() => {
          if (pending.status === "waiting") void Promise.resolve().then(() => Linking.openURL(npmUrl(pending.url)))
            .then(() => setProblem(undefined), () => setProblem("npm approval could not be opened."));
        }}>Open npm</ActionButton>
        <ActionButton emphasis="secondary" size="small" disabled={cancelling} onPress={() => void stop()}>Cancel</ActionButton>
        {pending.status === "working" ? <Spinner color="color" /> : null}
      </Actions>
      <Dim>{`On npm, choose “Skip two-factor authentication for the next 5 minutes” to approve all ${pending.count} at once.`}</Dim>
      {error}
    </YStack>;
  }

  const rows = packages.status === "success" ? packages.data[connectionId] ?? [] : [];
  const count = rows.filter(({ verified }) => !verified).length;
  return <>
    {children}
    {rows.length === 0 ? null : <YStack px="4" py="3" gap="2">
      <Dim>Trusted publishing</Dim>
      {rows.map(({ packageName, repository, workflowFile, environment, verified }) =>
        <XStack key={packageName} gap="2" items="flex-start" justify="space-between" py="2" borderBottomWidth={1} borderColor="border-color">
          <YStack flex={1} minW={0}>
            <Value>{packageName}</Value>
            <Dim>{`${repository} · ${workflowFile} · ${environment}`}</Dim>
          </YStack>
          <Dim>{verified ? "✓ Verified" : "Not set up"}</Dim>
        </XStack>)}
      {count === 0 ? null : <Actions>
        <ActionButton emphasis="primary" size="small" disabled={starting} onPress={() => void begin()}>
          {`Set up trusted publishing (${count})`}
        </ActionButton>
      </Actions>}
      {error}
    </YStack>}
  </>;
}
