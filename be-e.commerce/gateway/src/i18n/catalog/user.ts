import type { CatalogEntry } from "../translate";

/**
 * userServices. Error codes (`USER_NOT_FOUND`…) are the source text of the
 * `also` aliases: the service returns the code as `message`, the gateway turns
 * it into a sentence and sets `code` to the key.
 */
export const USER_CATALOG: readonly CatalogEntry[] = [
  // Permissions
  { key: "user.permissionDenied", en: "Permission denied", vi: "Bạn không có quyền" },
  { key: "user.permissionGranted", en: "Permission granted", vi: "Đã cấp quyền" },

  // Accounts and sessions
  { key: "user.registered", en: "User registered successfully", vi: "Đăng ký thành công" },
  { key: "user.loggedIn", en: "User logged in successfully", vi: "Đăng nhập thành công" },
  { key: "user.loggedOut", en: "Logout successful", vi: "Đã đăng xuất", also: ["Logged out"] },
  { key: "user.notAuthenticated", en: "User not authenticated", vi: "Bạn chưa đăng nhập" },
  { key: "user.twoFactorSuccess", en: "2FA authentication successful", vi: "Xác thực hai lớp thành công", also: ["Admin 2FA successful"] },
  { key: "user.tokenRefreshed", en: "Token refreshed successfully", vi: "Đã làm mới phiên đăng nhập" },
  { key: "user.refreshTokenRequired", en: "Refresh token is required", vi: "Thiếu mã làm mới phiên đăng nhập" },
  { key: "user.emailVerified", en: "Email verified successfully", vi: "Đã xác minh email" },
  { key: "user.tokenRequired", en: "Token is required", vi: "Thiếu mã xác minh" },
  { key: "user.tokenValid", en: "Token is valid", vi: "Mã hợp lệ" },
  { key: "user.profileUpdated", en: "Profile updated successfully", vi: "Đã cập nhật hồ sơ" },
  { key: "user.accountDeleted", en: "Account deleted successfully", vi: "Đã xoá tài khoản" },
  { key: "user.productIdRequired", en: "productId is required", vi: "Thiếu mã sản phẩm" },

  // Passwords and verification codes
  { key: "user.emailRequired", en: "Email is required", vi: "Vui lòng nhập email" },
  { key: "user.passwordRequired", en: "Password is required", vi: "Vui lòng nhập mật khẩu" },
  { key: "user.newPasswordRequired", en: "New password is required", vi: "Vui lòng nhập mật khẩu mới", also: ["NEW_PASSWORD_REQUIRED"] },
  { key: "user.oldPasswordRequired", en: "Old password is required", vi: "Vui lòng nhập mật khẩu hiện tại" },
  { key: "user.passwordTooShort", en: "Password must be at least 8 characters long", vi: "Mật khẩu phải có ít nhất 8 ký tự" },
  { key: "user.passwordChanged", en: "Password changed", vi: "Đã đổi mật khẩu", also: ["Complete change password."] },
  { key: "user.resetEmailSent", en: "Reset password email sent", vi: "Đã gửi email đặt lại mật khẩu" },
  { key: "user.otpRequiredMessage", en: "OTP is required", vi: "Vui lòng nhập mã xác minh" },
  { key: "user.adminOtpSent", en: "OTP sent to admin email", vi: "Đã gửi mã xác minh đến email quản trị viên" },

  // Validation
  { key: "user.nameRequired", en: "Name is required", vi: "Vui lòng nhập tên" },
  { key: "user.nameTooShort", en: "Name must be at least 6 characters long", vi: "Tên phải có ít nhất 6 ký tự" },
  { key: "user.invalidEmailFormat", en: "Invalid email format", vi: "Email không đúng định dạng" },
  { key: "user.validationFailed", en: "Validation failed", vi: "Dữ liệu không hợp lệ" },
  { key: "user.invalidBody", en: "Invalid request body", vi: "Nội dung yêu cầu không hợp lệ" },

  // Admin
  { key: "user.banned", en: "User banned successfully", vi: "Đã khoá người dùng" },
  { key: "user.reactivated", en: "User reactivated successfully", vi: "Đã mở khoá người dùng" },
  { key: "user.onlyAdminsBan", en: "Only admins can ban users", vi: "Chỉ quản trị viên mới được khoá người dùng" },
  { key: "user.cannotBanAdmin", en: "Cannot ban an admin or superadmin", vi: "Không thể khoá quản trị viên" },
  { key: "user.adminNotFound", en: "Admin not found", vi: "Không tìm thấy quản trị viên" },
  { key: "user.adminRoleNotFound", en: "Admin role not found", vi: "Không tìm thấy vai trò quản trị viên" },
  { key: "user.invalidTokenOrEmail", en: "Invalid token or email", vi: "Mã hoặc email không hợp lệ" },
  { key: "user.inviteUsedOrExpired", en: "Invite already used or expired", vi: "Lời mời đã được dùng hoặc đã hết hạn" },
  { key: "user.inviteExpired", en: "Invite has expired", vi: "Lời mời đã hết hạn" },
  { key: "user.invalidStaffRole", en: "Invalid staff role", vi: "Vai trò nhân sự không hợp lệ" },
  {
    key: "user.emailExists",
    en: "This email is already used by another account",
    vi: "Email đã được dùng cho tài khoản khác",
    also: ["Email already exists", "EMAIL_EXISTS"],
  },
  { key: "user.notAnAdmin", en: "This account does not have admin access", vi: "Tài khoản này không có quyền quản trị", also: ["NOT_AN_ADMIN"] },

  // Seller
  {
    key: "user.sellerCreated",
    en: "Seller account created. Please verify your email to complete the process.",
    vi: "Đã tạo tài khoản người bán. Hãy xác minh email để hoàn tất.",
  },
  { key: "user.sellerVerified", en: "Seller account verified successfully", vi: "Đã xác minh tài khoản người bán" },
  { key: "user.sellerRetrieved", en: "Seller profile retrieved successfully", vi: "Đã lấy hồ sơ người bán" },
  { key: "user.sellerUpdated", en: "Seller profile updated successfully", vi: "Đã cập nhật hồ sơ người bán" },
  { key: "user.sellerDeleted", en: "Seller account deleted successfully", vi: "Đã xoá tài khoản người bán" },

  // Error codes returned as `message`
  { key: "user.notFound", en: "User not found", vi: "Không tìm thấy tài khoản", also: ["USER_NOT_FOUND"] },
  { key: "user.invalidCredentials", en: "Incorrect email or password", vi: "Email hoặc mật khẩu không đúng", also: ["INVALID_CREDENTIALS"] },
  { key: "user.emailNotVerified", en: "Email not verified", vi: "Hãy xác minh email trước khi đăng nhập", also: ["EMAIL_NOT_VERIFIED"] },
  { key: "user.accountDisabled", en: "This account has been suspended", vi: "Tài khoản này đã bị khoá", also: ["ACCOUNT_DISABLED"] },
  {
    key: "user.adminAccount",
    en: "This is an admin account. Sign in at the admin portal",
    vi: "Đây là tài khoản quản trị. Hãy đăng nhập ở cổng quản trị",
    also: ["ADMIN_ACCOUNT"],
  },
  {
    key: "user.wrongPortal",
    // Sent by buyer sign-in for a staff account, by staff sign-in for the wrong role, and (via the
    // seller gate) for any portal, so the wording names no particular portal.
    en: "This account can't sign in here. Use the sign-in page for your role.",
    vi: "Tài khoản này không đăng nhập ở trang này. Hãy dùng đúng trang đăng nhập cho vai trò của bạn.",
    also: [
      "WRONG_PORTAL",
      "This account can't sign in here. Staff accounts sign in at the warehouse or shipper portal.",
      "Tài khoản này không đăng nhập được ở đây. Tài khoản nhân sự đăng nhập ở cổng kho hoặc shipper.",
    ],
  },
  { key: "user.otpRequired", en: "Enter the 6-digit code from your email", vi: "Nhập mã gồm 6 chữ số được gửi qua email", also: ["OTP_REQUIRED"] },
  { key: "user.invalidOtp", en: "That code doesn't match", vi: "Mã xác minh không khớp", also: ["INVALID_OTP"] },
  { key: "user.otpExpired", en: "That code has expired", vi: "Mã xác minh đã hết hạn", also: ["OTP_EXPIRED"] },
  {
    key: "user.otpAttemptsExceeded",
    en: "Too many wrong codes",
    vi: "Bạn đã nhập sai mã quá nhiều lần",
    also: ["OTP_ATTEMPTS_EXCEEDED"],
  },
  // Neutral wording: the same codes come from email links, invites and access or refresh tokens.
  {
    key: "user.invalidToken",
    en: "This link or session is no longer valid",
    vi: "Liên kết hoặc phiên đăng nhập không còn hợp lệ",
    also: ["INVALID_TOKEN"],
  },
  { key: "user.tokenExpired", en: "This link or session has expired", vi: "Liên kết hoặc phiên đăng nhập đã hết hạn", also: ["TOKEN_EXPIRED"] },
  { key: "user.oldPasswordIncorrect", en: "Your current password is not correct", vi: "Mật khẩu hiện tại không đúng", also: ["OLD_PASSWORD_INCORRECT"] },
  {
    key: "user.passwordSameAsOld",
    en: "Choose a password different from your current one",
    vi: "Hãy chọn mật khẩu khác với mật khẩu hiện tại",
    also: ["PASSWORD_SAME_AS_OLD"],
  },
  { key: "user.roleNotFound", en: "Role not found", vi: "Không tìm thấy vai trò", also: ["ROLE_NOT_FOUND"] },
  { key: "user.sellerRoleNotFound", en: "Seller role not found", vi: "Không tìm thấy vai trò người bán", also: ["SELLER_ROLE_NOT_FOUND"] },
  { key: "user.alreadySeller", en: "This account is already a seller", vi: "Tài khoản này đã là người bán", also: ["USER_ALREADY_A_SELLER"] },
  {
    key: "user.buyerRequired",
    en: "A buyer account is required to become a seller",
    vi: "Bạn cần có tài khoản người mua để trở thành người bán",
    also: ["BUYER_ACCOUNT_REQUIRED"],
  },
  { key: "user.addressRequired", en: "Address is required", vi: "Vui lòng nhập địa chỉ", also: ["ADDRESS_REQUIRED"] },
  { key: "user.phoneRequired", en: "Phone number is required", vi: "Vui lòng nhập số điện thoại", also: ["PHONE_REQUIRED"] },
  { key: "user.profileNotFound", en: "Profile not found", vi: "Không tìm thấy hồ sơ", also: ["USER_PROFILE_NOT_FOUND"] },
  {
    key: "user.historyNotErased",
    en: "Could not delete your activity history. Your account was kept. Try again later",
    vi: "Chưa xoá được lịch sử hoạt động nên tài khoản được giữ lại. Hãy thử lại sau",
    also: ["HISTORY_NOT_ERASED"],
  },
];
