import ExpoModulesCore
import UIKit

/// Offers a username and password to the system's save-password prompt.
///
/// iOS shows that prompt when a form with a username field and a new-password field is
/// submitted and dismissed, so the credential is put in such a form, in a sheet the athlete can
/// read and confirm. The system does not report whether its own prompt saved the credential, so
/// "saved" means the athlete confirmed the form, and "cancelled" means they dismissed it.
final class SavePasswordForm: UIViewController {
  private let username: String
  private let password: String
  private var completion: ((String) -> Void)?

  init(username: String, password: String, completion: @escaping (String) -> Void) {
    self.username = username
    self.password = password
    self.completion = completion
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = .pageSheet
  }

  required init?(coder: NSCoder) { nil }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground

    let userField = Self.field(text: username, type: .username)
    let passField = Self.field(text: password, type: .newPassword)
    passField.isSecureTextEntry = false

    var save = UIButton.Configuration.filled()
    save.title = NSLocalizedString("Save", comment: "")
    let saveButton = UIButton(configuration: save, primaryAction: UIAction { [weak self] _ in
      self?.finish("saved")
    })
    var cancel = UIButton.Configuration.plain()
    cancel.title = NSLocalizedString("Cancel", comment: "")
    let cancelButton = UIButton(configuration: cancel, primaryAction: UIAction { [weak self] _ in
      self?.finish("cancelled")
    })

    let stack = UIStackView(arrangedSubviews: [userField, passField, saveButton, cancelButton])
    stack.axis = .vertical
    stack.spacing = 12
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 24),
      stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
    ])
  }

  /// A swipe down closes the sheet without either button.
  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    complete("cancelled")
  }

  private func finish(_ result: String) {
    complete(result)
    dismiss(animated: true)
  }

  private func complete(_ result: String) {
    let done = completion
    completion = nil
    done?(result)
  }

  private static func field(text: String, type: UITextContentType) -> UITextField {
    let field = UITextField()
    field.text = text
    field.textContentType = type
    field.borderStyle = .roundedRect
    field.autocapitalizationType = .none
    field.autocorrectionType = .no
    return field
  }
}
