import { Text, View } from "react-native";
import { styles } from "./styles";

export interface SignInRequestShown {
  readonly callers: ReadonlyArray<{ readonly programs: ReadonlyArray<string> }>;
  readonly machine?: { readonly name: string; readonly trusted: boolean };
  readonly ipAddress?: string;
}

/**
 * Who asks to sign in, as `@jive-sh/server` describes the request (`signInRequests:describe`): each program that
 * asked, as its chain of program names from the oldest ancestor to the direct caller; the machine, by the name the
 * account gave it (or its operating system's name), and whether the account trusts it; and the address the request
 * came from. A row the request doesn't carry is left out: the Jive app and jive 0.12 or older name no machine or
 * programs. The address is shown as it came, never turned into a place.
 */
export function SignInRequestDetails({ request }: { readonly request: SignInRequestShown }) {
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
          <DetailRow label="Trust"><Text style={styles.detailValue}>{request.machine.trusted ? "Trusted machine" : "Untrusted machine"}</Text></DetailRow>
        </>
      ) : null}
      {request.ipAddress !== undefined ? (
        <DetailRow label="IP address"><Text style={styles.detailValue}>{request.ipAddress}</Text></DetailRow>
      ) : null}
    </View>
  );
}

function DetailRow({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <View role="group" accessibilityLabel={label} style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <View style={styles.detailValues}>{children}</View>
    </View>
  );
}
