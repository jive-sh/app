import { Option } from "effect";
import {
  capabilitiesForPermission,
  hasNeededBy,
  providerResourceGroups,
  resourceKey,
  resourceNeededBy,
  type ConnectorResourcePermission,
} from "../connectorResources";
import { hasData, type LiveRead } from "../liveQueries";
import { formatFailure } from "../problem";
import { ErrorText, Text } from "../theme/components";
import { drawSome } from "../theme/drawSome";
import { Dim } from "../theme/rows";
import { MONO_FAMILY, OUTLINE, RADIUS_CONTROL, RADIUS_SMALL, WEIGHT_STRONG } from "../theme/shape";
import { Checkbox, Spinner, XStack, YStack } from "../theme/tamagui";

function PermissionWarning({ warning, maybeDropped }: { readonly warning: string; readonly maybeDropped: Option.Option<string> }) {
  const split = warning.replace(/([;.!?])\s+/g, "$1\n").split("\n");
  const lines = split.map((line) => line.trim()).filter((line) => line !== "");
  const items = [...lines, ...Option.toArray(maybeDropped)];
  if (items.length === 1) {
    return (
      <>
        {items.map((line, index) => (
          <Text key={index} fontSize={13}>
            {line}
          </Text>
        ))}
      </>
    );
  }
  return (
    <>
      {items.map((line, index) => (
        <XStack key={index} gap="2">
          <Text fontSize={13} aria-hidden>
            •
          </Text>
          <Text fontSize={13} flex={1}>
            {line}
          </Text>
        </XStack>
      ))}
    </>
  );
}

const CHECKBOX_SIZE = 18;

/** Provider-owned permission card: monospace permission names + bulleted capabilities + `Needed by` (`Workflows` & `Repositories`). */
function PermissionResourceCard({
  resource,
  checked,
  disabled,
  maybeBadge,
  onToggle,
}: {
  readonly resource: ConnectorResourcePermission;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly maybeBadge: Option.Option<string>;
  readonly onToggle: () => void;
}) {
  const needed = resourceNeededBy(resource);
  const hasAnyCapabilities = resource.permissions.some((permission) => capabilitiesForPermission(resource, permission).length > 0);
  const trimmedDescription = resource.description.trim();
  const showFallbackDescription = !hasAnyCapabilities && trimmedDescription !== "" && trimmedDescription !== resource.label.trim();

  return (
    <Checkbox
      size={false}
      aria-label={resource.label}
      disabled={disabled}
      aria-disabled={disabled}
      checked={checked}
      onCheckedChange={onToggle}
      cursor={disabled ? "default" : "pointer"}
      bg="transparent"
      w="100%"
      maxW="100%"
      {...OUTLINE}
      rounded={RADIUS_CONTROL}
      borderColor={checked ? "primary-background" : "border-color"}
      p="3"
      flexDirection="row"
      items="flex-start"
      justify="flex-start"
      gap="2-5"
    >
      <XStack
        w={CHECKBOX_SIZE}
        h={CHECKBOX_SIZE}
        shrink={0}
        rounded={RADIUS_SMALL}
        borderWidth={2}
        borderColor={checked ? "primary-background" : "border-color"}
        bg={checked ? "primary-background" : "transparent"}
        items="center"
        justify="center"
        opacity={disabled ? 0.55 : 1}
        mt="0-5"
      >
        {checked && (
          <Text color="primary-color" fontSize={12} fontWeight={WEIGHT_STRONG}>
            ✓
          </Text>
        )}
      </XStack>
      <YStack flex={1} minW={0} gap="2">
        <XStack items="center" justify="space-between" gap="2">
          <Text fontSize={14} fontWeight={WEIGHT_STRONG} flex={1} minW={0} text="left">
            {resource.label}
          </Text>
          {drawSome(maybeBadge, (badge) => (
            <Dim fontSize={12} shrink={0}>
              {badge}
            </Dim>
          ))}
        </XStack>

        {resource.permissions.map((permission) => {
          const capabilities = capabilitiesForPermission(resource, permission);
          return (
            <YStack key={permission} gap="0-5">
              <Text fontFamily={MONO_FAMILY} fontSize={12} fontWeight={WEIGHT_STRONG} text="left">
                {permission}
              </Text>
              {capabilities.map((capability, index) => (
                <XStack key={index} gap="1-5" items="flex-start" pl="1">
                  <Dim fontSize={12} aria-hidden>
                    •
                  </Dim>
                  <Dim fontSize={12} flex={1} text="left">
                    {capability}
                  </Dim>
                </XStack>
              ))}
            </YStack>
          );
        })}

        {showFallbackDescription && (
          <Dim fontSize={12} text="left">
            {trimmedDescription}
          </Dim>
        )}

        {hasNeededBy(needed) && (
          <YStack pt="2" borderTopWidth={1} borderColor="line-color" gap="1-5">
            <Text fontSize={11} fontWeight={WEIGHT_STRONG} color="muted-color" text="left">
              Needed by
            </Text>
            {needed.workflows.length > 0 && (
              <YStack gap="0-5">
                <Text fontSize={12} fontWeight={WEIGHT_STRONG} text="left">
                  Workflows
                </Text>
                {needed.workflows.map((workflow, index) => (
                  <XStack key={index} gap="1-5" items="flex-start" pl="1">
                    <Dim fontSize={12} aria-hidden>
                      •
                    </Dim>
                    <Text fontSize={12} flex={1} text="left">
                      {workflow}
                    </Text>
                  </XStack>
                ))}
              </YStack>
            )}
            {needed.repositories.length > 0 && (
              <YStack gap="0-5">
                <Text fontSize={12} fontWeight={WEIGHT_STRONG} text="left">
                  Repositories
                </Text>
                {needed.repositories.map((repository, index) => (
                  <XStack key={index} gap="1-5" items="flex-start" pl="1">
                    <Dim fontSize={12} aria-hidden>
                      •
                    </Dim>
                    <Text fontSize={12} flex={1} text="left">
                      {repository}
                    </Text>
                  </XStack>
                ))}
              </YStack>
            )}
            {needed.legacy.length > 0 && (
              <YStack gap="0-5">
                {needed.legacy.map((item, index) => (
                  <XStack key={index} gap="1-5" items="flex-start" pl="1">
                    <Dim fontSize={12} aria-hidden>
                      •
                    </Dim>
                    <Text fontSize={12} flex={1} text="left">
                      {item}
                    </Text>
                  </XStack>
                ))}
              </YStack>
            )}
          </YStack>
        )}
      </YStack>
    </Checkbox>
  );
}

/** What the connector says the checked resource types let the new credential do. */
export interface PermissionGrant {
  readonly title: string;
  readonly warning: LiveRead<{ readonly warning: string }>;
  /** What stops working on the account this sign-in replaces. */
  readonly maybeDropped: Option.Option<string>;
}

interface ConnectorPermissionsProps {
  readonly resourcePermissions: ReadonlyArray<ConnectorResourcePermission>;
  /** The checked resource types, by `resourceKey`. */
  readonly checked: ReadonlySet<string>;
  /** The resource types the account already has. */
  readonly enabledKeys: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly onChange: (update: (before: ReadonlySet<string>) => ReadonlySet<string>) => void;
  readonly maybeGrant: Option.Option<PermissionGrant>;
}

/** Every resource type a connector can be signed in for, as a checkbox with its permissions and what needs it, over what the checked ones grant. */
export function ConnectorPermissions({ resourcePermissions, checked, enabledKeys, disabled, onChange, maybeGrant }: ConnectorPermissionsProps) {
  const groups = providerResourceGroups(resourcePermissions);
  const toggle = (key: string) =>
    onChange((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return (
    <>
      {groups.map((group) => (
        <YStack key={group.provider} gap="2">
          {groups.length > 1 && (
            <Text fontFamily={MONO_FAMILY} fontSize={12} color="muted-color" fontWeight={WEIGHT_STRONG}>
              {group.provider}
            </Text>
          )}
          {group.resources.map((resource) => {
            const key = resourceKey(resource);
            return (
              <PermissionResourceCard
                key={key}
                resource={resource}
                checked={checked.has(key)}
                disabled={disabled}
                maybeBadge={enabledKeys.has(key) ? Option.some("Enabled") : Option.none()}
                onToggle={() => toggle(key)}
              />
            );
          })}
        </YStack>
      ))}
      {drawSome(maybeGrant, ({ title, warning, maybeDropped }) => (
        <YStack {...OUTLINE} borderStyle="dashed" borderColor="border-color" rounded={RADIUS_CONTROL} p="3" gap="1">
          <Text fontSize={13} fontWeight={WEIGHT_STRONG}>
            {title}
          </Text>
          {hasData(warning) ? (
            <PermissionWarning warning={warning.data.warning} maybeDropped={maybeDropped} />
          ) : warning._tag === "Failed" ? (
            <ErrorText mt="0" text="left">
              {formatFailure(warning.error, "Couldn’t load requested permissions.")}
            </ErrorText>
          ) : (
            <Spinner color="color" self="flex-start" />
          )}
        </YStack>
      ))}
    </>
  );
}
