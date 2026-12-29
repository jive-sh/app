import Foundation

// The same synthetic session as src/convex/orgSessionToken.test.ts and PasskeyCeremonyTest.kt.
let derived = try JiveWebAuthn.orgSessionToken(
  orgMasterKey: "wok5IeT3wvAYmiM5Rco3pIvGa4d0tDiyUz4uDEVlpbM", organization: "acme"
)
precondition(derived == "jive_org_XEmyoEzpgAojbDI2BtW1bmtaVHPMuHRtZhVXKREp4uk", "Organization session derivation differs from JavaScript")

func passkey(_ organization: String, _ rpId: String, _ credentialId: String) -> JiveCachedPasskey {
  JiveCachedPasskey(
    organization: organization, displayName: "Jive (\(organization))", rpId: rpId, credentialId: credentialId,
    publicKeySpki: "", userHandle: "", recordIdentifier: "\(organization):\(credentialId)"
  )
}

let cached = [
  passkey("acme", "npmjs.com", "npm-acme"),
  passkey("beta", "npmjs.com", "npm-beta"),
  passkey("acme", "github.com", "github-acme"),
  passkey("not-owned", "npmjs.com", "npm-other"),
]
let owned = ["acme", "beta"].map { JiveCachedOrganization(name: $0, convexUrl: "https://\($0).example") }

struct Case {
  let name: String
  let rpId: String
  let accepted: Set<String>
  let offered: [String]
}
let cases = [
  Case(name: "a site that lists credentials Jive doesn't have is offered nothing", rpId: "npmjs.com", accepted: ["somebody-elses"], offered: []),
  Case(name: "a site that lists one of them is offered exactly that one", rpId: "npmjs.com", accepted: ["somebody-elses", "npm-beta"], offered: ["npm-beta"]),
  Case(name: "a site that lists none is offered what it has in owned organizations", rpId: "NPMJS.com", accepted: [], offered: ["npm-acme", "npm-beta"]),
  Case(name: "a passkey of an organization the account doesn't own is not offered", rpId: "npmjs.com", accepted: ["npm-other"], offered: []),
  Case(name: "another site is offered nothing", rpId: "example.com", accepted: [], offered: []),
]

var failed = 0
for one in cases {
  let offered = jivePasskeyOffers(rpId: one.rpId, acceptedCredentialIds: one.accepted, passkeys: cached, ownedOrganizations: owned)
    .map { $0.passkey.credentialId }
  let passed = offered == one.offered
  if !passed { failed += 1 }
  print(passed ? "ok" : "FAILED", one.name, passed ? "" : "offered \(offered)")
}
exit(failed == 0 ? 0 : 1)
