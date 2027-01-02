import AuthenticationServices
import Foundation
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

/// Native iOS 17+ / macOS 14+ AutoFill Credential Provider Extension (`ASCredentialProviderViewController`)
/// backing organization passkeys (`Jive (<org>)`) through each organization's Convex server.
final class CredentialProviderViewController: ASCredentialProviderViewController {
  private enum Mode {
    case idle
    case configuration
    case register(rpId: String, clientDataHash: Data, userVerification: JiveUserVerification)
    case assertChoice(
      rpId: String,
      clientDataHash: Data,
      acceptedCredentialIds: [Data],
      userVerification: JiveUserVerification
    )
  }

  private struct ChoiceRow {
    let title: String
    let subtitle: String
    let organization: JiveCachedOrganization
    /// The passkey to sign in with, and nil for a row that makes one.
    let passkey: JiveCachedPasskey?
  }

  private let coordinator = JivePasskeyCoordinator(
    store: JiveSharedStore(),
    server: JiveConvexClient(),
    verifier: JiveLocalAuthenticationVerifier(),
    identityWriter: JiveSystemCredentialIdentityWriter()
  )
  private var mode: Mode = .idle
  private var choices: [ChoiceRow] = []
  private var busy = false
  private var requestGeneration: UInt64 = 0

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

  deinit {
    coordinator.invalidateActiveAuthentication()
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    setupUI()
  }

  #if canImport(UIKit)
  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    cancelInFlightAuthentication()
  }
  #elseif canImport(AppKit)
  override func viewWillDisappear() {
    super.viewWillDisappear()
    cancelInFlightAuthentication()
  }
  #endif

  // MARK: - Silent Assertion (iOS 17+ / macOS 14+)

  @available(iOS 17.0, macOS 14.0, *)
  override func provideCredentialWithoutUserInteraction(for credentialRequest: any ASCredentialRequest) {
    let generation = nextGeneration()
    Task {
      let result = await coordinator.provideCredentialWithoutUserInteraction(for: credentialRequest)
      await MainActor.run {
        guard generation == self.requestGeneration else { return }
        switch result {
        case .success(let credential):
          self.extensionContext.completeAssertionRequest(using: credential, completionHandler: nil)
        case .failure(let error):
          self.cancelWithError(error.extensionErrorCode)
        }
      }
    }
  }

  // MARK: - Interactive Passkey Registration (iOS 17+ / macOS 14+)

  @available(iOS 17.0, macOS 14.0, *)
  override func prepareInterface(forPasskeyRegistration registrationRequest: any ASCredentialRequest) {
    _ = nextGeneration()
    switch coordinator.prepareRegistration(for: registrationRequest) {
    case .cancel(let code):
      cancelWithError(code)
    case .ready(let session):
      mode = .register(
        rpId: session.rpId,
        clientDataHash: session.clientDataHash,
        userVerification: session.userVerification
      )
      if !session.hasSession {
        choices = []
        renderState(title: "Save Passkey", status: "Sign in to the Jive app first to create an organization passkey.")
        return
      }
      if session.organizations.isEmpty {
        choices = []
        renderState(title: "Save Passkey", status: "No Jive organizations with a server are synced yet. Open Jive to sync your organizations.")
        return
      }
      choices = session.organizations.map { org in
        ChoiceRow(title: org.displayName, subtitle: session.rpId, organization: org, passkey: nil)
      }
      renderState(title: "Save Passkey for \(session.rpId)", status: "Choose the Jive organization that will hold this passkey.")
    }
  }

  // MARK: - Interactive Passkey Assertion (iOS 17+ / macOS 14+)

  @available(iOS 17.0, macOS 14.0, *)
  override func prepareInterfaceToProvideCredential(for credentialRequest: any ASCredentialRequest) {
    _ = nextGeneration()
    applyAssertionPreparation(coordinator.prepareAssertion(for: credentialRequest))
  }

  @available(iOS 17.0, macOS 14.0, *)
  override func prepareCredentialList(
    for serviceIdentifiers: [ASCredentialServiceIdentifier],
    requestParameters: ASPasskeyCredentialRequestParameters
  ) {
    _ = nextGeneration()
    applyAssertionPreparation(coordinator.prepareCredentialList(requestParameters: requestParameters))
  }

  // MARK: - Extension Configuration UI

  override func prepareInterfaceForExtensionConfiguration() {
    _ = nextGeneration()
    mode = .configuration
    choices = []
    let hasSession = coordinator.store.readOrgMasterKey() != nil
    let orgs = coordinator.store.readOrganizations()
    let passkeys = coordinator.store.readPasskeys()
    let status = hasSession
      ? "Signed in to Jive with \(orgs.count) organization(s) and \(passkeys.count) synced passkey(s)."
      : "Open the Jive app and sign in to enable organization passkeys."
    renderState(title: "Jive Passkey Provider", status: status, cancelTitle: "Done")
  }

  // MARK: - Assertion & Registration Execution

  private func applyAssertionPreparation(_ decision: JivePreparationDecision<JiveAssertionSession>) {
    switch decision {
    case .cancel(let code):
      cancelWithError(code)
    case .ready(let session):
      guard session.hasSession else {
        choices = []
        renderState(title: "Sign In with Jive", status: "Sign in to the Jive app first to use an organization passkey.")
        return
      }
      mode = .assertChoice(
        rpId: session.rpId,
        clientDataHash: session.clientDataHash,
        acceptedCredentialIds: session.acceptedCredentialIds,
        userVerification: session.userVerification
      )
      choices = session.offers.map { offer in
        ChoiceRow(
          title: offer.organization.displayName,
          subtitle: session.rpId,
          organization: offer.organization,
          passkey: offer.passkey
        )
      }
      renderState(
        title: "Sign In to \(session.rpId)",
        status: choices.isEmpty
          ? "Jive has no passkey this site accepts. One made on another device is here once Jive has been opened."
          : "Choose an organization passkey."
      )
    }
  }

  private func selectChoice(at index: Int) {
    guard !busy, index >= 0, index < choices.count else { return }
    let row = choices[index]

    if #available(iOS 17.0, macOS 14.0, *) {
      switch mode {
      case .register(let rpId, let clientDataHash, let userVerification):
        let generation = nextGeneration()
        setBusy(true, status: "Creating passkey in \(row.organization.displayName)…")
        Task {
          let result = await coordinator.completeRegistration(
            org: row.organization,
            rpId: rpId,
            clientDataHash: clientDataHash,
            userVerification: userVerification
          )
          await MainActor.run {
            guard generation == self.requestGeneration else { return }
            switch result {
            case .success(let credential):
              self.extensionContext.completeRegistrationRequest(using: credential, completionHandler: nil)
            case .failure(let error):
              self.handleCeremonyFailure(error)
            }
          }
        }

      case .assertChoice(let rpId, let clientDataHash, let acceptedCredentialIds, let userVerification):
        guard let passkey = row.passkey else { return }
        let generation = nextGeneration()
        setBusy(true, status: "Signing in with \(row.organization.displayName)…")
        Task {
          let result = await coordinator.completeAssertion(
            org: row.organization,
            passkey: passkey,
            rpId: rpId,
            acceptedCredentialIds: acceptedCredentialIds,
            clientDataHash: clientDataHash,
            userHandle: JiveWebAuthn.organizationUserHandle(row.organization.name),
            userVerification: userVerification
          )
          await MainActor.run {
            guard generation == self.requestGeneration else { return }
            switch result {
            case .success(let credential):
              self.extensionContext.completeAssertionRequest(using: credential, completionHandler: nil)
            case .failure(let error):
              self.handleCeremonyFailure(error)
            }
          }
        }

      case .idle, .configuration:
        break
      }
    }
  }

  private func handleCeremonyFailure(_ error: JiveCeremonyError) {
    if error.shouldCancelExtensionRequest {
      cancelWithError(error.extensionErrorCode)
    } else {
      setBusy(false, status: error.localizedDescription)
    }
  }

  // MARK: - Cancellation Helpers

  private func nextGeneration() -> UInt64 {
    requestGeneration &+= 1
    coordinator.invalidateActiveAuthentication()
    return requestGeneration
  }

  private func cancelInFlightAuthentication() {
    requestGeneration &+= 1
    coordinator.invalidateActiveAuthentication()
  }

  private func cancelWithError(_ code: ASExtensionError.Code) {
    cancelInFlightAuthentication()
    let error = NSError(domain: ASExtensionErrorDomain, code: code.rawValue)
    extensionContext.cancelRequest(withError: error)
  }

  @objc private func handleCancelTapped() {
    if case .configuration = mode {
      cancelInFlightAuthentication()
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
