import { Text, View } from "react-native";
import { useStyles } from "../theme";

export interface SignInRequestShown {
  readonly callers: ReadonlyArray<{ readonly programs: ReadonlyArray<string> }>;
  readonly machine?: { readonly name: string; readonly trusted: boolean; readonly keyName?: string };
  readonly ipAddress?: string;
  readonly location?: { readonly city?: string; readonly region?: string; readonly countryCode?: string; readonly latitude: number; readonly longitude: number };
  /** A program's request naming no machine (jive 0.12 or older); `previousSignInAt` is when that machine last signed in. */
  readonly unidentifiedMachine?: { readonly previousSignInAt?: number };
}

/** `Toronto, Ontario, CA`, or nothing when the server placed the address no closer than coordinates. */
export const placeNameOf = (location: { readonly city?: string; readonly region?: string; readonly countryCode?: string }): string | undefined => {
  const parts = [location.city, location.region, location.countryCode].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(", ");
};

/**
 * Who asks to sign in, as `@jive-sh/server` describes the request (`signInRequests:describe`): each program that
 * asked, as its chain of program names from the oldest ancestor to the direct caller; the machine, by the nickname the
 * account gave it (or its operating system's name), the name of its key, and whether the account trusts it; and where
 * the request came from. Trust is a label whose job is to make a fake machine stand out (Alex, 2026-11-28: "if it shows
 * up as not trusted then it'll immediately be sus"): a trusted machine gets a green ✓ and the words "Trusted machine",
 * an untrusted one a ⚠ and "Not trusted" on a highlighted row, so the two differ in symbol, words and shape, never in
 * color alone. A row the request doesn't carry is left out: the Jive app and jive 0.12 or older name no machine or
 * programs.
 */
export function SignInRequestDetails({ request }: { readonly request: SignInRequestShown }) {
  const styles = useStyles();
  const programChains = request.callers.map(({ programs }) => programs.join(" › ")).filter((chain) => chain !== "");
  return (
    <View style={styles.details}>
      {programChains.length > 0 ? (
        <DetailRow label="Asked by">
          {programChains.map((chain, index) => <Text key={index} style={styles.detailValue}>{chain}</Text>)}
        </DetailRow>
      ) : null}
      {request.machine !== undefined ? (
        <>
          <DetailRow label="Machine"><Text style={styles.detailValue}>{request.machine.name}</Text></DetailRow>
          {request.machine.keyName !== undefined ? (
            <DetailRow label="Key"><Text style={styles.detailValue}>{request.machine.keyName}</Text></DetailRow>
          ) : null}
          <DetailRow label="Trust">
            {request.machine.trusted
              ? <Text style={[styles.detailValue, styles.trusted]}>✓ Trusted machine</Text>
              : <Text style={[styles.detailValue, styles.notTrusted]}>⚠ Not trusted</Text>}
          </DetailRow>
        </>
      ) : null}
      {request.unidentifiedMachine !== undefined ? (
        <>
          <DetailRow label="Machine">
            <Text style={[styles.detailValue, styles.notTrusted]}>⚠ Unknown machine</Text>
            <Text style={styles.detailValue}>An old version of jive that can't say which machine it is. Upgrade jive on that machine (jive upgrade) to see its name and where it is.</Text>
          </DetailRow>
          {request.unidentifiedMachine.previousSignInAt !== undefined ? (
            <DetailRow label="Last signed in"><Text style={styles.detailValue}>{new Date(request.unidentifiedMachine.previousSignInAt).toLocaleString()}</Text></DetailRow>
          ) : null}
        </>
      ) : null}
      {request.location !== undefined && placeNameOf(request.location) !== undefined ? (
        <DetailRow label="Near"><Text style={styles.detailValue}>{placeNameOf(request.location)}</Text></DetailRow>
      ) : null}
      {request.ipAddress !== undefined ? (
        <DetailRow label="IP address"><Text style={styles.detailValue}>{request.ipAddress}</Text></DetailRow>
      ) : null}
    </View>
  );
}

export function DetailRow({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  const styles = useStyles();
  return (
    <View role="group" accessibilityLabel={label} style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <View style={styles.detailValues}>{children}</View>
    </View>
  );
}
