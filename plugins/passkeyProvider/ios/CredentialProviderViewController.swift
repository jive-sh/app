import AuthenticationServices
import Foundation
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

/// Native iOS 17+ / macOS 14+ AutoFill Credential Provider Extension (`ASCredentialProviderViewController`)
/// backing organization passkeys (`Jive (<org>)`) through `@jive-sh/server` and each organization's Convex server.
final class CredentialProviderViewController: ASCredentialProviderViewController {
  private enum Mode {
    case idle
    case configuration
    case register(rpId: String, clientDataHash: Data)
    case assertChoice(rpId: String, clientDataHash: Data)
  }

  private struct ChoiceRow {
    let title: String
    let subtitle: String
    let organization: JiveCachedOrganization
    /// The passkey to sign in with, and nil for a row that makes one.
    let passkey: JiveCachedPasskey?
  }

  private let store = JiveSharedStore()
  private let convex = JiveConvexClient()
  private var mode: Mode = .idle
  private var choices: [ChoiceRow] = []
  private var busy = false

  #if canImport(UIKit)
  private let titleLabel = UILabel()
  private let statusLabel = UILabel()
  private let tableView = UITableView(frame: .zero, style: .insetGrouped)
  private let spinner = UIActivityIndicatorView(style: .medium)
  private let cancelButton = UIButton(type: .system)
  #elseif canImport(AppKit)
  private let titleField = NSTextField(labelWithString: "Jive")
  private let statusField = NSTextField(wrappingLabelWithString: "")
  private let choicesStack = NSStackView()
  private let spinner = NSProgressIndicator()
  private let cancelButton = NSButton(title: "Cancel", target: nil, action: nil)
  #endif

  override func viewDidLoad() {
    super.viewDidLoad()
    setupUI()
  }

  // MARK: - Silent Assertion (iOS 17+ / macOS 14+)

  @available(iOS 17.0, macOS 14.0, *)
  override func provideCredentialWithoutUserInteraction(for credentialRequest: any ASCredentialRequest) {
    guard let passkeyRequest = credentialRequest as? ASPasskeyCredentialRequest,
          let identity = passkeyRequest.credentialIdentity as? ASPasskeyCredentialIdentity,
          let sessionToken = store.readSessionToken(),
          let serverUrl = store.readServerUrl(),
          let offer = offers(rpId: identity.relyingPartyIdentifier, acceptedCredentialIds: [identity.credentialID])
            .first(where: { $0.passkey.recordIdentifier == identity.recordIdentifier })
    else {
      cancelWithUserInteractionRequired()
      return
    }

    Task {
      do {
        let credential = try await performAssertion(
          sessionToken: sessionToken,
          serverUrl: serverUrl,
          org: offer.organization,
          rpId: identity.relyingPartyIdentifier,
          credentialId: offer.passkey.credentialId,
          clientDataHash: passkeyRequest.clientDataHash,
          userHandle: identity.userHandle
        )
        await MainActor.run {
          self.extensionContext.completeAssertionRequest(using: credential, completionHandler: nil)
        }
      } catch {
        await MainActor.run {
          self.cancelWithUserInteractionRequired()
        }
      }
    }
  }

  // MARK: - Interactive Passkey Registration (iOS 17+ / macOS 14+)

  @available(iOS 17.0, macOS 14.0, *)
  override func prepareInterface(forPasskeyRegistration registrationRequest: any ASCredentialRequest) {
    guard let passkeyRequest = registrationRequest as? ASPasskeyCredentialRequest,
          let identity = passkeyRequest.credentialIdentity as? ASPasskeyCredentialIdentity
    else {
      cancelWithError(ASExtensionError.failed)
      return
    }

    let rpId = identity.relyingPartyIdentifier
    mode = .register(rpId: rpId, clientDataHash: passkeyRequest.clientDataHash)
    let orgs = store.readOrganizations()
    let hasSession = store.readSessionToken() != nil && store.readServerUrl() != nil

    if !hasSession {
      choices = []
      renderState(title: "Save Passkey", status: "Sign in to the Jive app first to create an organization passkey.")
      return
    }
    if orgs.isEmpty {
      choices = []
      renderState(title: "Save Passkey", status: "No Jive organizations with a server are synced yet. Open Jive to sync your organizations.")
      return
    }

    choices = orgs.map { org in
      ChoiceRow(title: org.displayName, subtitle: rpId, organization: org, passkey: nil)
    }
    renderState(title: "Save Passkey for \(rpId)", status: "Choose the Jive organization that will hold this passkey.")
  }

  // MARK: - Interactive Passkey Assertion (iOS 17+ / macOS 14+)

  @available(iOS 17.0, macOS 14.0, *)
  override func prepareInterfaceToProvideCredential(for credentialRequest: any ASCredentialRequest) {
    guard let passkeyRequest = credentialRequest as? ASPasskeyCredentialRequest,
          let identity = passkeyRequest.credentialIdentity as? ASPasskeyCredentialIdentity
    else {
      cancelWithError(ASExtensionError.failed)
      return
    }

    loadAssertionChoices(
      rpId: identity.relyingPartyIdentifier,
      clientDataHash: passkeyRequest.clientDataHash,
      acceptedCredentialIds: [identity.credentialID]
    )
  }

  @available(iOS 17.0, macOS 14.0, *)
  override func prepareCredentialList(
    for serviceIdentifiers: [ASCredentialServiceIdentifier],
    requestParameters: ASPasskeyCredentialRequestParameters
  ) {
    loadAssertionChoices(
      rpId: requestParameters.relyingPartyIdentifier,
      clientDataHash: requestParameters.clientDataHash,
      acceptedCredentialIds: requestParameters.allowedCredentials
    )
  }

  // MARK: - Extension Configuration UI

  override func prepareInterfaceForExtensionConfiguration() {
    mode = .configuration
    choices = []
    let hasSession = store.readSessionToken() != nil
    let orgs = store.readOrganizations()
    let passkeys = store.readPasskeys()
    let status = hasSession
      ? "Signed in to Jive with \(orgs.count) organization(s) and \(passkeys.count) synced passkey(s)."
      : "Open the Jive app and sign in to enable organization passkeys."
    renderState(title: "Jive Passkey Provider", status: status, cancelTitle: "Done")
  }

  // MARK: - Assertion & Registration Execution

  private func offers(rpId: String, acceptedCredentialIds: [Data]) -> [JivePasskeyOffer] {
    jivePasskeyOffers(
      rpId: rpId,
      acceptedCredentialIds: Set(acceptedCredentialIds.map(JiveWebAuthn.base64UrlEncode)),
      passkeys: store.readPasskeys(),
      ownedOrganizations: store.readOrganizations()
    )
  }

  @available(iOS 17.0, macOS 14.0, *)
  private func loadAssertionChoices(rpId: String, clientDataHash: Data, acceptedCredentialIds: [Data]) {
    guard store.readSessionToken() != nil, store.readServerUrl() != nil else {
      choices = []
      renderState(title: "Sign In with Jive", status: "Sign in to the Jive app first to use an organization passkey.")
      return
    }
    mode = .assertChoice(rpId: rpId, clientDataHash: clientDataHash)
    choices = offers(rpId: rpId, acceptedCredentialIds: acceptedCredentialIds).map { offer in
      ChoiceRow(title: offer.organization.displayName, subtitle: rpId, organization: offer.organization, passkey: offer.passkey)
    }
    renderState(
      title: "Sign In to \(rpId)",
      status: choices.isEmpty
        ? "Jive has no passkey this site accepts. One made on another device is here once Jive has been opened."
        : "Choose an organization passkey."
    )
  }

  private func selectChoice(at index: Int) {
    guard !busy, index >= 0, index < choices.count else { return }
    let row = choices[index]
    guard let sessionToken = store.readSessionToken(), let serverUrl = store.readServerUrl() else {
      renderState(title: "Jive", status: "Session expired. Sign in to the Jive app and try again.")
      return
    }

    if #available(iOS 17.0, macOS 14.0, *) {
      switch mode {
      case .register(let rpId, let clientDataHash):
        setBusy(true, status: "Creating passkey in \(row.organization.displayName)…")
        Task {
          do {
            let credential = try await performRegistration(
              sessionToken: sessionToken,
              serverUrl: serverUrl,
              org: row.organization,
              rpId: rpId,
              clientDataHash: clientDataHash
            )
            await MainActor.run {
              self.extensionContext.completeRegistrationRequest(using: credential, completionHandler: nil)
            }
          } catch {
            await MainActor.run {
              self.setBusy(false, status: error.localizedDescription)
            }
          }
        }

      case .assertChoice(let rpId, let clientDataHash):
        guard let passkey = row.passkey else { return }
        setBusy(true, status: "Signing in with \(row.organization.displayName)…")
        Task {
          do {
            let accessToken = try await convex.requestOrganizationAccessToken(
              serverUrl: serverUrl,
              sessionToken: sessionToken,
              organization: row.organization.name
            )
            let credential = try await performAssertionWithAccessToken(
              accessToken: accessToken,
              org: row.organization,
              rpId: rpId,
              credentialId: passkey.credentialId,
              clientDataHash: clientDataHash,
              userHandle: JiveWebAuthn.organizationUserHandle(row.organization.name)
            )
            await MainActor.run {
              self.extensionContext.completeAssertionRequest(using: credential, completionHandler: nil)
            }
          } catch {
            await MainActor.run {
              self.setBusy(false, status: error.localizedDescription)
            }
          }
        }

      case .idle, .configuration:
        break
      }
    }
  }

  @available(iOS 17.0, macOS 14.0, *)
  private func performRegistration(
    sessionToken: String,
    serverUrl: String,
    org: JiveCachedOrganization,
    rpId: String,
    clientDataHash: Data
  ) async throws -> ASPasskeyRegistrationCredential {
    let accessToken = try await convex.requestOrganizationAccessToken(
      serverUrl: serverUrl,
      sessionToken: sessionToken,
      organization: org.name
    )
    let created = try await convex.createPasskey(
      orgConvexUrl: org.convexUrl,
      accessToken: accessToken,
      rpId: rpId
    )
    let credentialIdData = try JiveWebAuthn.base64UrlDecode(created.credentialId)
    let spkiData = try JiveWebAuthn.base64UrlDecode(created.publicKeySpki)
    let authData = try JiveWebAuthn.buildRegistrationAuthenticatorData(
      rpId: rpId,
      credentialId: credentialIdData,
      publicKeySpki: spkiData
    )
    let attestationObject = JiveWebAuthn.buildAttestationObject(authenticatorData: authData)

    let userHandle = JiveWebAuthn.organizationUserHandle(org.name)
    let recordIdentifier = "\(org.name):\(created.credentialId)"
    let cached = JiveCachedPasskey(
      organization: org.name,
      displayName: org.displayName,
      rpId: rpId.lowercased(),
      credentialId: created.credentialId,
      publicKeySpki: created.publicKeySpki,
      userHandle: JiveWebAuthn.base64UrlEncode(userHandle),
      recordIdentifier: recordIdentifier
    )
    store.savePasskey(cached)

    let identity = ASPasskeyCredentialIdentity(
      relyingPartyIdentifier: rpId.lowercased(),
      userName: org.displayName,
      credentialID: credentialIdData,
      userHandle: userHandle,
      recordIdentifier: recordIdentifier
    )
    try? await ASCredentialIdentityStore.shared.saveCredentialIdentities([identity])

    return ASPasskeyRegistrationCredential(
      relyingParty: rpId,
      clientDataHash: clientDataHash,
      credentialID: credentialIdData,
      attestationObject: attestationObject
    )
  }

  @available(iOS 17.0, macOS 14.0, *)
  private func performAssertion(
    sessionToken: String,
    serverUrl: String,
    org: JiveCachedOrganization,
    rpId: String,
    credentialId: String,
    clientDataHash: Data,
    userHandle: Data
  ) async throws -> ASPasskeyAssertionCredential {
    let accessToken = try await convex.requestOrganizationAccessToken(
      serverUrl: serverUrl,
      sessionToken: sessionToken,
      organization: org.name
    )
    return try await performAssertionWithAccessToken(
      accessToken: accessToken,
      org: org,
      rpId: rpId,
      credentialId: credentialId,
      clientDataHash: clientDataHash,
      userHandle: userHandle
    )
  }

  @available(iOS 17.0, macOS 14.0, *)
  private func performAssertionWithAccessToken(
    accessToken: String,
    org: JiveCachedOrganization,
    rpId: String,
    credentialId: String,
    clientDataHash: Data,
    userHandle: Data
  ) async throws -> ASPasskeyAssertionCredential {
    let authData = JiveWebAuthn.buildAssertionAuthenticatorData(rpId: rpId)
    let signedBytes = authData + clientDataHash
    let rawSignature = try await convex.signPasskeyAssertion(
      orgConvexUrl: org.convexUrl,
      accessToken: accessToken,
      rpId: rpId,
      credentialId: credentialId,
      signedBytes: signedBytes
    )
    let derSignature = try JiveWebAuthn.rawEcdsaToDer(rawSignature)
    let credentialIdData = try JiveWebAuthn.base64UrlDecode(credentialId)

    return ASPasskeyAssertionCredential(
      userHandle: userHandle,
      relyingParty: rpId,
      signature: derSignature,
      clientDataHash: clientDataHash,
      authenticatorData: authData,
      credentialID: credentialIdData
    )
  }

  // MARK: - Cancellation Helpers

  private func cancelWithUserInteractionRequired() {
    cancelWithError(ASExtensionError.userInteractionRequired)
  }

  private func cancelWithError(_ code: ASExtensionError.Code) {
    let error = NSError(domain: ASExtensionErrorDomain, code: code.rawValue)
    extensionContext.cancelRequest(withError: error)
  }

  @objc private func handleCancelTapped() {
    if case .configuration = mode {
      extensionContext.completeExtensionConfigurationRequest()
    } else {
      cancelWithError(ASExtensionError.userCanceled)
    }
  }

  // MARK: - Platform UI (UIKit on iOS/iPadOS/Mac Catalyst, AppKit on macOS)

  private func setupUI() {
    #if canImport(UIKit)
    view.backgroundColor = .systemGroupedBackground

    titleLabel.font = .preferredFont(forTextStyle: .headline)
    titleLabel.numberOfLines = 0

    statusLabel.font = .preferredFont(forTextStyle: .subheadline)
    statusLabel.textColor = .secondaryLabel
    statusLabel.numberOfLines = 0

    cancelButton.setTitle("Cancel", for: .normal)
    cancelButton.addTarget(self, action: #selector(handleCancelTapped), for: .touchUpInside)

    let headerRow = UIStackView(arrangedSubviews: [titleLabel, spinner, cancelButton])
    headerRow.axis = .horizontal
    headerRow.alignment = .center
    headerRow.spacing = 8

    let headerStack = UIStackView(arrangedSubviews: [headerRow, statusLabel])
    headerStack.axis = .vertical
    headerStack.spacing = 6
    headerStack.translatesAutoresizingMaskIntoConstraints = false

    tableView.translatesAutoresizingMaskIntoConstraints = false
    tableView.dataSource = self
    tableView.delegate = self

    view.addSubview(headerStack)
    view.addSubview(tableView)

    NSLayoutConstraint.activate([
      headerStack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 16),
      headerStack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
      headerStack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
      tableView.topAnchor.constraint(equalTo: headerStack.bottomAnchor, constant: 12),
      tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    #elseif canImport(AppKit)
    titleField.font = .boldSystemFont(ofSize: 15)
    statusField.textColor = .secondaryLabelColor
    spinner.style = .spinning
    spinner.controlSize = .small
    spinner.isDisplayedWhenStopped = false

    cancelButton.target = self
    cancelButton.action = #selector(handleCancelTapped)

    choicesStack.orientation = .vertical
    choicesStack.alignment = .leading
    choicesStack.spacing = 8

    let headerRow = NSStackView(views: [titleField, spinner, cancelButton])
    headerRow.orientation = .horizontal
    headerRow.spacing = 8

    let root = NSStackView(views: [headerRow, statusField, choicesStack])
    root.orientation = .vertical
    root.alignment = .leading
    root.spacing = 12
    root.translatesAutoresizingMaskIntoConstraints = false

    view.addSubview(root)
    NSLayoutConstraint.activate([
      root.topAnchor.constraint(equalTo: view.topAnchor, constant: 16),
      root.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
      root.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
      root.bottomAnchor.constraint(lessThanOrEqualTo: view.bottomAnchor, constant: -16),
    ])
    #endif
  }

  private func renderState(title: String, status: String, cancelTitle: String = "Cancel") {
    #if canImport(UIKit)
    titleLabel.text = title
    statusLabel.text = status
    cancelButton.setTitle(cancelTitle, for: .normal)
    tableView.reloadData()
    #elseif canImport(AppKit)
    titleField.stringValue = title
    statusField.stringValue = status
    cancelButton.title = cancelTitle
    for subview in choicesStack.arrangedSubviews {
      choicesStack.removeArrangedSubview(subview)
      subview.removeFromSuperview()
    }
    for (idx, choice) in choices.enumerated() {
      let button = NSButton(title: "\(choice.title) — \(choice.subtitle)", target: self, action: #selector(handleMacChoice(_:)))
      button.tag = idx
      choicesStack.addArrangedSubview(button)
    }
    #endif
  }

  private func setBusy(_ isBusy: Bool, status: String) {
    busy = isBusy
    #if canImport(UIKit)
    statusLabel.text = status
    tableView.isUserInteractionEnabled = !isBusy
    if isBusy { spinner.startAnimating() } else { spinner.stopAnimating() }
    #elseif canImport(AppKit)
    statusField.stringValue = status
    if isBusy { spinner.startAnimation(nil) } else { spinner.stopAnimation(nil) }
    for case let button as NSButton in choicesStack.arrangedSubviews {
      button.isEnabled = !isBusy
    }
    #endif
  }

  #if canImport(AppKit)
  @objc private func handleMacChoice(_ sender: NSButton) {
    selectChoice(at: sender.tag)
  }
  #endif
}

#if canImport(UIKit)
extension CredentialProviderViewController: UITableViewDataSource, UITableViewDelegate {
  func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
    choices.count
  }

  func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
    let cell = tableView.dequeueReusableCell(withIdentifier: "JiveOrgCell")
      ?? UITableViewCell(style: .subtitle, reuseIdentifier: "JiveOrgCell")
    let row = choices[indexPath.row]
    cell.textLabel?.text = row.title
    cell.detailTextLabel?.text = row.subtitle
    cell.accessoryType = .disclosureIndicator
    return cell
  }

  func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    tableView.deselectRow(at: indexPath, animated: true)
    selectChoice(at: indexPath.row)
  }
}
#endif
