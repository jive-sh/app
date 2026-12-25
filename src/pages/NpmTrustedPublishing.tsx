import { useEffect, useRef, useState, type ReactNode } from "react";
import { Linking, Platform } from "react-native";
import { organizationCalls } from "../convex";
import { makeFunctionReference } from "../convex/functions";
import { useHoldRestart } from "../appUpdate";
import { onForeground } from "../foreground";
import { hasData, useOrganizationQuery } from "../liveQueries";
import { CONNECTORS_UNAVAILABLE } from "../organizationConnectorsData";
import type { Organization } from "../session";
import { ActionButton, Actions, ErrorText, Value } from "../theme/components";
import { Dim, RowName } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";

type Package = { packageName: string; repository: string; workflowFile: string; environment: string; verified: boolean };
type Active = { requestId: string; count: number; account: string; pollAfterMs: number };
type Pending = Active & ({ status: "waiting"; url: string } | { status: "working" });
type Reply = Pending | { status: "done" } | { status: "refused"; reason: string };
type Ended = Pick<Active, "count" | "account"> & { reason: string };
const list = makeFunctionReference<"query", Record<string, never>, Record<string, Package[]>>("npmTrust:list");
const start = makeFunctionReference<"action", { connectionId: string }, Reply>("npmTrust:start");
const poll = makeFunctionReference<"action", { connectionId: string; requestId: string }, Reply>("npmTrust:poll");
const cancel = makeFunctionReference<"action", { connectionId: string; requestId: string }, boolean>("npmTrust:cancel");
const firstReleaseTarget = makeFunctionReference<"query", { connectionId: string }, { packageName: string; verified: boolean } | null>("npmTrust:firstRelease");
const startFirstRelease = makeFunctionReference<"action", { connectionId: string }, Reply>("npmTrust:startFirstRelease");
const pollFirstRelease = makeFunctionReference<"action", { connectionId: string; requestId: string }, Reply>("npmTrust:pollFirstRelease");
const cancelFirstRelease = makeFunctionReference<"action", { connectionId: string; requestId: string }, boolean>("npmTrust:cancelFirstRelease");

/** npm's approval page, or none when the server sent an address that isn't one of npm's own pages. */
function npmUrl(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  return url.origin !== "https://www.npmjs.com" || url.username || url.password || url.hash ? undefined : url.href;
}

type PublishingProps = {
  organization: Organization;
  connectionId: string;
  children?: ReactNode;
};

export function NpmTrustedPublishing({ children, ...connection }: PublishingProps) {
  return <>
    <NpmPublishingFlow {...connection}>{children}</NpmPublishingFlow>
    <NpmPublishingFlow {...connection} firstRelease />
  </>;
}

function NpmPublishingFlow({ organization, connectionId, children, firstRelease = false }: PublishingProps & {
  firstRelease?: boolean;
}) {
  const calls = () => organizationCalls(organization, CONNECTORS_UNAVAILABLE);
  const packages = useOrganizationQuery(organization, { query: list, args: firstRelease ? "skip" : {}, unavailable: CONNECTORS_UNAVAILABLE });
  const bootstrap = useOrganizationQuery(organization, {
    query: firstReleaseTarget, args: firstRelease ? { connectionId } : "skip", unavailable: CONNECTORS_UNAVAILABLE,
  });
  const [pending, setPending] = useState<Pending>();
  // An approval that npm or Jive ended keeps its panel, saying why, until the owner starts again or closes it.
  const [ended, setEnded] = useState<Ended>();
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [problem, setProblem] = useState<string>();
  const busy = useRef(false);
  const closing = useRef(false);
  useHoldRestart(starting || pending !== undefined);

  const fail = (reason: string) => {
    const shown = pending ?? ended;
    setPending(undefined);
    if (shown === undefined) setProblem(reason);
    else setEnded({ reason, count: shown.count, account: shown.account });
  };

  const apply = (reply: Reply) => {
    if (reply.status === "waiting" || reply.status === "working") {
      setEnded(undefined);
      setPending(reply);
    } else if (reply.status === "refused") fail(reply.reason);
    else {
      setPending(undefined);
      setEnded(undefined);
      setProblem(undefined);
    }
  };

  useEffect(() => {
    if (pending === undefined || cancelling) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => { timer = setTimeout(() => void check(), pending.pollAfterMs); };
    const check = async () => {
      if (busy.current || !live || closing.current) return;
      busy.current = true;
      clearTimeout(timer);
      try {
        const reply = await calls().action(firstRelease ? pollFirstRelease : poll, { connectionId, requestId: pending.requestId });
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
  }, [organization.name, organization.convexServer?.url, connectionId, pending, cancelling, firstRelease]);

  const begin = async () => {
    if (busy.current) return;
    busy.current = true;
    setStarting(true);
    setProblem(undefined);
    try {
      apply(await calls().action(firstRelease ? startFirstRelease : start, { connectionId }));
    } catch {
      fail("npm approval could not be started.");
    } finally {
      busy.current = false;
      setStarting(false);
    }
  };

  const stop = async () => {
    if (pending === undefined || closing.current) return;
    closing.current = true;
    setCancelling(true);
    try {
      if (await calls().action(firstRelease ? cancelFirstRelease : cancel, { connectionId, requestId: pending.requestId })) {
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
    const address = pending.status === "waiting" ? npmUrl(pending.url) : undefined;
    // On the website npm's page is a real link, so its address can be copied into another browser profile.
    const openNpm = address === undefined || cancelling ? null : Platform.OS === "web"
      ? <Value self="center" render={<a href={address} target="_blank" rel="noopener noreferrer" />} textDecorationLine="underline">Open npm</Value>
      : <Value self="center" role="link" textDecorationLine="underline" onPress={() => {
        void Linking.openURL(address).then(() => setProblem(undefined), () => setProblem("npm approval could not be opened."));
      }}>Open npm</Value>;
    return <YStack px="4" py="3" gap="2">
      <RowName>Approve on npm</RowName>
      <XStack justify="space-between" gap="2"><Dim>Packages</Dim><Value>{pending.count}</Value></XStack>
      <XStack justify="space-between" gap="2"><Dim>Account</Dim><Value>{pending.account}</Value></XStack>
      <Actions>
        {openNpm}
        <ActionButton emphasis="secondary" size="small" disabled={cancelling} onPress={() => void stop()}>Cancel</ActionButton>
        {pending.status === "working" ? <Spinner color="color" /> : null}
      </Actions>
      {address === undefined ? null : <YStack gap="1">
        <Dim>Address</Dim>
        <Value aria-label="npm address" select="text" overflowWrap="anywhere">{address}</Value>
      </YStack>}
      <Dim>{firstRelease
        ? "Approve on npm using your npm passkey or security key, then return to Jive."
        : `On npm, choose “Skip two-factor authentication for the next 5 minutes” to approve all ${pending.count} at once.`}</Dim>
      {pending.status === "waiting" && address === undefined ? <ErrorText mt="0" text="left">npm approval could not be opened.</ErrorText> : error}
    </YStack>;
  }

  if (ended !== undefined) {
    return <YStack px="4" py="3" gap="2">
      <RowName>Approve on npm</RowName>
      <XStack justify="space-between" gap="2"><Dim>Packages</Dim><Value>{ended.count}</Value></XStack>
      <XStack justify="space-between" gap="2"><Dim>Account</Dim><Value>{ended.account}</Value></XStack>
      <ErrorText mt="0" text="left">{ended.reason}</ErrorText>
      <Actions>
        <ActionButton emphasis="primary" size="small" disabled={starting} onPress={() => void begin()}>Start again</ActionButton>
        <ActionButton emphasis="secondary" size="small" disabled={starting} onPress={() => setEnded(undefined)}>Close</ActionButton>
      </Actions>
    </YStack>;
  }

  if (firstRelease) {
    if (!hasData(bootstrap) || bootstrap.data === null) return null;
    return <YStack px="4" py="3" gap="2">
      <RowName>First npm release</RowName>
      <Value>{bootstrap.data.packageName}</Value>
      {bootstrap.data.verified ? <Dim>✓ Trusted publisher verified</Dim> : <>
        <Dim>Publish the 0.0.0 placeholder and register its GitHub Actions trusted publisher.</Dim>
        <Actions>
          <ActionButton emphasis="primary" size="small" disabled={starting} onPress={() => void begin()}>Set up first release</ActionButton>
        </Actions>
      </>}
      {error}
    </YStack>;
  }

  const rows = hasData(packages) ? packages.data[connectionId] ?? [] : [];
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
