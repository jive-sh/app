import { api } from "@jive-sh/server-client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Linking } from "react-native";
import { clipboard } from "../clipboard";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { failureOf } from "../problem";
import { githubDeviceUrl, pollRepositoryProof, repositoryName, startRepositoryProof, type RepositoryProof } from "../selfHostedRepositoryProof";
import { server, serverWithoutRenewal } from "../server";
import { ActionButton, ErrorText, TextField, Value } from "../theme/components";
import { Dim, Field, RowName } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";

export function SelfHostedRepositorySetup({ name, onDone }: { name: string; onDone: () => Promise<void> }) {
  const sessionToken = useLiveSession();
  const required = useLiveQuery(api.organizations.requiredResources, sessionToken === undefined ? "skip" : { sessionToken, name });
  const done = useEffectEvent(onDone);
  const [recordedResource, setRecordedResource] = useState<string>();
  const item = required.status === "success" ? required.data.find(resource => !resource.chosen && resource.name !== recordedResource) : undefined;
  // Older deployments return an empty list while self-hosted proof is disabled.
  const complete = required.status === "success" && item === undefined;
  const finished = useRef(false);
  useEffect(() => {
    if (complete && !finished.current) {
      finished.current = true;
      void done();
    }
  }, [complete]);
  if (required.status === "error") return <ErrorText>{failureOf(required.error)}</ErrorText>;
  if (required.status !== "success" || complete || sessionToken === undefined) return <Spinner color="color" />;
  if (item?.provider !== "git-host" || item.type !== "repository") return <Dim>Repository verification unavailable on this deployment</Dim>;
  return <Verification key={item.name} name={name} sessionToken={sessionToken} resource={item.name} label={item.label}
    onRecorded={() => setRecordedResource(item.name)} />;
}

function Verification({ name, sessionToken, resource, label, onRecorded }: {
  name: string; sessionToken: string; resource: string; label: string; onRecorded: () => void;
}) {
  const [value, setValue] = useState("");
  const [proof, setProof] = useState<RepositoryProof>();
  const [problem, setProblem] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState(false);
  const busy = useRef(false);
  const polling = useRef(false);
  const [canGoBack, setCanGoBack] = useState(true);
  const target = repositoryName(value);
  const recorded = useEffectEvent(onRecorded);
  const start = async () => {
    if (!target || busy.current) return;
    busy.current = true;
    polling.current = false;
    setCanGoBack(true);
    setCopied(false);
    setStarting(true);
    setProblem(undefined);
    try {
      const result = await server.action(startRepositoryProof, { sessionToken, name, resource, ...target });
      if (result.status === "refused") setProblem(result.reason);
      else if (!githubDeviceUrl(result.verificationUrl)) setProblem("Invalid GitHub verification address");
      else setProof(result);
    } catch (cause) { setProblem(failureOf(cause)); }
    finally { busy.current = false; setStarting(false); }
  };
  useEffect(() => {
    if (!proof) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const fail = (message: string) => { setProblem(message); setProof(undefined); };
    const schedule = (delay: number) => {
      timer = setTimeout(async () => {
        if (Date.now() >= proof.expiresAt) return fail("Verification expired");
        polling.current = true;
        setCanGoBack(false);
        try {
          const result = await serverWithoutRenewal.action(pollRepositoryProof, { sessionToken, proofId: proof.proofId });
          if (!active) return;
          if (result.status === "pending") {
            polling.current = false;
            setCanGoBack(true);
            schedule(result.intervalMs);
            setProblem(undefined);
          } else if (result.status === "refused") fail(result.reason);
          else if (result.status === "recorded" && (result.repository.owner + "/" + result.repository.name).toLowerCase() === value.trim().toLowerCase()) recorded();
          else fail("Repository verification failed");
        } catch (cause) {
          if (!active) return;
          // The server may have recorded this attempt before the response was lost.
          // Keep the same proof until the subscription confirms it or polling resolves.
          setProblem(failureOf(cause));
          schedule(proof.intervalMs);
        }
      }, Math.min(Math.max(1000, delay), Math.max(0, proof.expiresAt - Date.now())));
    };
    schedule(proof.intervalMs);
    return () => { active = false; clearTimeout(timer); };
  }, [proof, sessionToken, value]);
  return <YStack gap="3">
    <RowName>{label}</RowName>
    <Dim>Enter a repository where you have GitHub admin access.</Dim>
    <Field name="GitHub repository"><TextField aria-label="GitHub repository" placeholder="owner/repository" value={value}
      disabled={starting || !!proof} onChangeText={setValue} autoCapitalize="none" /></Field>
    {proof ? <>
      <Dim>Open GitHub and enter this code to verify {value.trim()}.</Dim>
      <Value>{proof.userCode}</Value>
      <ActionButton emphasis="primary" onPress={() => void Linking.openURL(proof.verificationUrl).catch(() => setProblem("Open failed"))}>Open GitHub</ActionButton>
      <ActionButton emphasis="secondary" onPress={() => void clipboard.write(proof.userCode).then(() => setCopied(true), () => setProblem("Copy failed"))}>{copied ? "Copied" : "Copy code"}</ActionButton>
      <Dim>Waiting for GitHub verification…</Dim>
      <ActionButton emphasis="secondary" disabled={!canGoBack} onPress={() => { if (!polling.current) { setProof(undefined); setProblem(undefined); } }}>Back</ActionButton>
    </> : <ActionButton emphasis="primary" disabled={!target || starting} onPress={() => void start()}>{problem ? "Retry" : "Verify repository"}</ActionButton>}
    {problem ? <ErrorText>{problem}</ErrorText> : null}
  </YStack>;
}
