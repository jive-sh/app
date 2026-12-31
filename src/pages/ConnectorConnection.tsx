import { Option } from "effect";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { Linking } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import type { RequestedResource } from "../connectorResources";
import {
  connectorApprovalUrl,
  connectorInputLabel,
  getConnectorInputs,
  readSignInReply,
  type ConnectorConnectDeclaration,
  type ConnectorSignInReply,
  type WaitingForConnector,
  type SignInOption,
} from "../connectorSignIn";
import { connectorSignIn } from "../organizationConnectorsData";
import { onForeground } from "../foreground";
import { inAppBrowser } from "../inAppBrowser";
import type { Organization } from "../session";
import { Problem, formatFailure, userError } from "../problem";
import { Actions, SmallButton, Text, TextField, Value } from "../theme/components";
import type { Content } from "../theme/content";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim, RowName } from "../theme/rows";
import { OUTLINE, RADIUS_CONTROL, WEIGHT_STRONG } from "../theme/shape";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { createTimer } from "../timer";
import { ChoiceField, ChoiceFieldWithDetail } from "./ConnectorField";

type State = { readonly status: "form" } | { readonly status: "starting" } | { readonly status: "waiting"; readonly request: WaitingForConnector };

/** Sign-in transport used by `ConnectorSignIn` (an organization's server or `@jive-sh/server`'s pending git-host flow). */
export interface ConnectorSignInDriver {
  readonly start: (asked: { readonly inputs: Record<string, string>; readonly requested: ReadonlyArray<RequestedResource> }) => Promise<unknown>;
  readonly poll: (request: WaitingForConnector) => Promise<unknown>;
}

interface ConnectorSignInBaseProps {
  readonly name: string;
  readonly declaration: ConnectorConnectDeclaration;
  /** The resource types the new credential is asked for, which the connection then has. */
  readonly requested: ReadonlyArray<RequestedResource>;
  /** What the page shows above the sign-in's own fields. */
  readonly fields: Content;
  readonly onConnected: (connectionId: string) => void;
  readonly cancelLabel: string;
  readonly onProgress: (inProgress: boolean) => void;
  readonly onCancel: () => void;
  /** Starts the sign-in when shown, with no tap, for a connector whose sign-in asks nothing or already has inputs. */
  readonly startAtOnce: boolean;
  /** Pre-validated inputs collected by the parent form before starting sign-in. */
  readonly maybeInitialInputs: Option.Option<Record<string, string>>;
}

interface ConnectorSignInProps extends ConnectorSignInBaseProps {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly mount: string;
  readonly maybeMethod: Option.Option<string>;
}

interface ConnectorSignInWithDriverProps extends ConnectorSignInBaseProps {
  readonly driver: ConnectorSignInDriver;
}

/** What a refused sign-in says, by the reason the organization's server gives. */
function refusalText(reason: string, name: string): string {
  if (reason === "expired") {
    return userError(`${name} sign-in expired.`, "The approval timed out before it was completed.", `Select Connect ${name} to start a new sign-in.`);
  }
  if (reason === "denied") {
    return userError(`${name} sign-in was denied.`, `Access wasn’t approved on ${name}.`, `Select Connect ${name} and approve the request to connect.`);
  }
  if (reason === "additional accounts are unavailable until activated for this organization") {
    return userError(
      `Couldn’t connect another ${name} account.`,
      "Additional accounts aren’t enabled for this organization yet.",
      "Use the existing connected account or enable additional accounts for this organization.",
    );
  }
  if (reason.includes("couldn't start authorization")) {
    return userError(`Couldn’t start ${name} sign-in.`, `${name} didn’t return an authorization code.`, "Try again in a moment.");
  }
  return userError(`Couldn’t connect ${name}.`, "Only organization owners can connect accounts here.", "Ask an organization owner to connect this account.");
}

export function ConnectionTypeChoice({
  options,
  selected,
  onChoose,
}: {
  readonly options: ReadonlyArray<SignInOption>;
  readonly selected: SignInOption;
  readonly onChoose: (id: string) => void;
}) {
  return (
    <>
      <ChoiceField
        name="Connection type"
        value={selected.label}
        options={options.map(({ id, label }) => ({ key: id, label }))}
        maybeSelected={Option.some(selected.id)}
        onChoose={onChoose}
      />
      {selected.description !== "" && <Dim>{selected.description}</Dim>}
    </>
  );
}

export function SetupStep({ number, children }: { readonly number: number; readonly children: Content }) {
  return (
    <XStack gap="3" items="flex-start">
      <XStack w={24} h={24} rounded={12} bg="primary-background" items="center" justify="center" shrink={0}>
        <Text color="primary-color" fontSize={14} fontWeight={WEIGHT_STRONG}>
          {String(number)}
        </Text>
      </XStack>
      <YStack flex={1} minW={0} gap="2">
        {children}
      </YStack>
    </XStack>
  );
}

const instructionLines = ({ maybeInstructions }: ConnectorConnectDeclaration) =>
  Option.getOrElse(maybeInstructions, () => "")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^(?:\d+[.)]|[-•])\s+/, ""))
    .filter((line) => line !== "");

export function ConnectorInputs({
  declaration,
  values,
  onChange,
}: {
  readonly declaration: ConnectorConnectDeclaration;
  readonly values: ReadonlyMap<string, string>;
  readonly onChange: (name: string, value: string) => void;
}) {
  const instructions = instructionLines(declaration);
  return (
    <>
      {instructions.length > 0 && (
        <YStack {...OUTLINE} rounded={RADIUS_CONTROL} borderColor="border-color" p="3" gap="2">
          <RowName>Setup steps</RowName>
          {instructions.map((line, index) => (
            <SetupStep key={index} number={index + 1}>
              <Value>{line}</Value>
            </SetupStep>
          ))}
        </YStack>
      )}
      {declaration.inputs.map((field) => {
        const { name, input, maybeOptional, maybeSecret, maybeMultiline } = field;
        const label = connectorInputLabel(field);
        const optional = Option.contains(maybeOptional, true);
        const title = optional ? `${label} (optional)` : label;
        const description = drawSome(field.maybeDescription, (detail) => <Dim fontSize={13}>{detail}</Dim>);
        const maybeValue = Option.filter(Option.fromUndefinedOr(values.get(name)), (value) => value !== "");
        if (input._tag === "Choice") {
          const options = input.options.map((option) => ({ key: option, label: option }));
          return (
            <ChoiceFieldWithDetail
              key={name}
              name={title}
              value={Option.getOrElse(maybeValue, () => `Choose ${label.toLowerCase()}`)}
              maybeSelected={maybeValue}
              options={optional ? [{ key: "", label: "None" }, ...options] : options}
              onChoose={(value) => onChange(name, value)}
              detail={description}
            />
          );
        }
        return (
          <YStack key={name} gap="1">
            <Dim>{title}</Dim>
            {description}
            <TextField
              aria-label={title}
              value={Option.getOrElse(maybeValue, () => "")}
              onChangeText={(value: string) => onChange(name, value)}
              {...(Option.contains(maybeSecret, true) ? { type: "password" as const, secureTextEntry: true, autoCapitalize: "none" as const } : {})}
              {...(Option.contains(maybeMultiline, true) ? { multiline: true, minH: 96 } : {})}
            />
          </YStack>
        );
      })}
    </>
  );
}

export function ConnectorSignIn({ organization, mount, maybeMethod, ...rest }: ConnectorSignInProps) {
  const driver = useMemo<ConnectorSignInDriver>(() => connectorSignIn({ organization, mount, maybeMethod }), [organization, mount, maybeMethod]);
  return <ConnectorSignInWithDriver driver={driver} {...rest} />;
}

export function ConnectorSignInWithDriver({
  driver: signIn,
  name,
  declaration,
  requested,
  fields,
  cancelLabel,
  onConnected,
  onProgress,
  onCancel,
  startAtOnce,
  maybeInitialInputs,
}: ConnectorSignInWithDriverProps) {
  const [state, setState] = useState<State>({ status: "form" });
  const [values, setValues] = useState<ReadonlyMap<string, string>>(() =>
    Option.match(maybeInitialInputs, { onNone: () => new Map(), onSome: (initial) => new Map(Object.entries(initial)) }),
  );
  const [copied, setCopied] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  useHoldRestart("form", state.status !== "form" || [...values.values()].some((value) => value !== ""));

  const fail = (message: string) => {
    setProblem(Option.some(message));
    setState({ status: "form" });
    onProgress(false);
  };
  const applyReply = (reply: ConnectorSignInReply) => {
    switch (reply.status) {
      case "waiting":
        if (reply.step.kind !== declaration.steps[0].kind) {
          throw new Problem({
            why: "This connector returned an unsupported sign-in step.",
            recoveryAction: "Update the app or connector and try again.",
          });
        }
        connectorApprovalUrl(reply.step);
        setState({ status: "waiting", request: reply });
        break;
      case "completed":
        onConnected(reply.step.connectionId);
        break;
      case "refused":
        fail(refusalText(reply.reason, name));
        break;
    }
  };
  const applyPoll = useEffectEvent((answer: unknown) => {
    try {
      applyReply(readSignInReply(answer));
    } catch (cause) {
      fail(formatFailure(cause, `Couldn’t complete ${name} sign-in.`));
    }
  });
  const expire = useEffectEvent(() => fail(refusalText("expired", name)));

  useEffect(() => {
    if (state.status !== "waiting") return () => {};
    const { request } = state;
    let active = true;
    let polling = false;
    const next = createTimer();
    const end = () => {
      active = false;
      next.stop();
      expire();
    };
    const check = async () => {
      if (!active || polling) return;
      next.stop();
      if (Date.now() >= request.step.expiresAt) return end();
      polling = true;
      try {
        const answer = await signIn.poll(request);
        if (active) applyPoll(answer);
      } catch {
        if (active) wait();
      } finally {
        polling = false;
      }
    };
    const wait = () => next.start(check, Math.max(0, Math.min(request.step.pollAfterMs, request.step.expiresAt - Date.now())));
    wait();
    const deadline = setTimeout(end, Math.max(0, request.step.expiresAt - Date.now()));
    const stopForeground = onForeground(() => {
      check();
    });
    return () => {
      active = false;
      next.stop();
      clearTimeout(deadline);
      stopForeground();
    };
  }, [state, signIn]);

  const updateInput = (name: string, value: string) => {
    setValues((before) => new Map(before).set(name, value));
    setProblem(Option.none());
  };
  const connect = async () => {
    const maybeInputs = getConnectorInputs(declaration.inputs, values);
    if (Option.isNone(maybeInputs)) {
      setProblem(
        Option.some(userError(`Couldn’t start ${name} sign-in.`, "One or more required fields are missing.", "Fill in every required field and try again.")),
      );
      return;
    }
    setProblem(Option.none());
    setCopied(false);
    setState({ status: "starting" });
    onProgress(true);
    try {
      applyReply(readSignInReply(await signIn.start({ inputs: maybeInputs.value, requested })));
    } catch (cause) {
      fail(formatFailure(cause, `Couldn’t start ${name} sign-in.`));
    }
  };
  const startWhenShown = useEffectEvent(() => {
    if (startAtOnce && (declaration.inputs.length === 0 || Option.isSome(maybeInitialInputs))) connect();
  });
  useEffect(() => {
    startWhenShown();
  }, []);

  const error = <RowProblem maybeProblem={maybeProblem} />;
  const cancel = (
    <SmallButton emphasis="secondary" onPress={onCancel}>
      {cancelLabel}
    </SmallButton>
  );
  const title = `Connect ${name}`;
  if (state.status === "starting")
    return (
      <>
        <RowName>{title}</RowName>
        <Spinner color="color" self="flex-start" />
      </>
    );
  if (state.status === "waiting") {
    const { step } = state.request;
    const maybeCode = step.kind === "device-code" && step.userCode !== "" ? Option.some(step.userCode) : Option.none();
    const succeed = () => setProblem(Option.none());
    /** Inside the app where it can, so a sign-in and a passkey added after it share Android's Firefox; else the phone's own browser. */
    const openApproval = async (url: string) => {
      if ((await inAppBrowser.openOutsidePage(url))._tag !== "Ready") await Linking.openURL(url);
    };
    return (
      <>
        <RowName>{title}</RowName>
        {drawSome(maybeCode, (code) => (
          <SetupStep number={1}>
            <RowName>Copy your sign-in code</RowName>
            <YStack {...OUTLINE} rounded={RADIUS_CONTROL} borderStyle="dashed" borderColor="border-color" items="center" p="3">
              <Value fontSize={24} letterSpacing={3}>
                {code}
              </Value>
            </YStack>
            <Actions>
              <SmallButton
                emphasis="secondary"
                onPress={() => {
                  clipboard.write(code).then(
                    () => {
                      setCopied(true);
                      succeed();
                    },
                    () =>
                      setProblem(
                        Option.some(
                          userError("Couldn’t copy the sign-in code.", "Your device blocked clipboard access.", "Enter the code shown above manually."),
                        ),
                      ),
                  );
                }}
              >
                {copied ? "Copied" : "Copy code"}
              </SmallButton>
            </Actions>
          </SetupStep>
        ))}
        <SetupStep number={Option.isSome(maybeCode) ? 2 : 1}>
          <RowName>{`Approve in ${name}`}</RowName>
          {instructionLines(declaration).map((line, index) => (
            <Value key={index}>{line}</Value>
          ))}
          <Actions>
            <SmallButton
              emphasis="primary"
              onPress={() => {
                openApproval(connectorApprovalUrl(step)).then(succeed, () =>
                  setProblem(
                    Option.some(
                      userError(
                        `Couldn’t open ${name}.`,
                        "Your device couldn’t open the approval link in a browser.",
                        Option.isSome(maybeCode)
                          ? "Try again, or copy the code and open the approval page manually."
                          : "Check your browser settings and try again.",
                      ),
                    ),
                  ),
                );
              }}
            >{`Open ${name}`}</SmallButton>
          </Actions>
        </SetupStep>
        <SetupStep number={Option.isSome(maybeCode) ? 3 : 2}>
          <RowName>Return here</RowName>
          <Value>Waiting for you to approve…</Value>
          <Actions>{cancel}</Actions>
        </SetupStep>
        {error}
      </>
    );
  }
  return (
    <>
      {fields}
      <ConnectorInputs declaration={declaration} values={values} onChange={updateInput} />
      <Actions>
        <SmallButton
          emphasis="primary"
          onPress={() => {
            connect();
          }}
        >
          {title}
        </SmallButton>
        {cancel}
      </Actions>
      {error}
    </>
  );
}
