import type { MailStrings } from '@/infra/mail/i18n/en';

export const vi: MailStrings = {
  common: {
    expiresOn: 'Liên kết này sẽ hết hạn vào {{expires}} và chỉ dùng được một lần.',
    buttonFallback:
      'Nếu nút không hoạt động, hãy sao chép liên kết sau và dán vào trình duyệt của bạn:',
    footerAutomated: 'Đây là email tự động từ NAFRI — vui lòng không trả lời.',
  },
  invite: {
    subjectOwner: 'Thiết lập {{org}} trên NAFRI',
    subjectMember: 'Bạn được mời tham gia {{org}}',
    headingOwner: 'Thiết lập {{org}}',
    headingMember: 'Tham gia {{org}}',
    introOwnerBy: '{{name}} đã mời bạn thiết lập {{org}} trên NAFRI.',
    introOwner: 'Bạn được mời thiết lập {{org}} trên NAFRI.',
    introMemberBy: '{{name}} đã mời bạn tham gia {{org}} trên NAFRI.',
    introMember: 'Bạn được mời tham gia {{org}} trên NAFRI.',
    cta: 'Đặt mật khẩu và đăng nhập',
    ignore: 'Nếu bạn không mong đợi lời mời này, bạn có thể bỏ qua email này.',
  },
  passwordReset: {
    subject: 'Đặt lại mật khẩu của bạn',
    heading: 'Đặt lại mật khẩu của bạn',
    intro: 'Chúng tôi đã nhận được yêu cầu đặt lại mật khẩu cho tài khoản NAFRI của bạn.',
    cta: 'Đặt lại mật khẩu',
    ignore:
      'Nếu bạn không yêu cầu điều này, bạn có thể bỏ qua email này — mật khẩu của bạn sẽ không thay đổi.',
  },
  emailChangeVerify: {
    subject: 'Xác nhận địa chỉ email mới của bạn',
    heading: 'Xác nhận địa chỉ email mới',
    intro: 'Xác nhận địa chỉ này để hoàn tất việc thay đổi email trên tài khoản NAFRI của bạn.',
    cta: 'Xác nhận email mới',
    expires: 'Liên kết này sẽ hết hạn sau 24 giờ.',
    ignore: 'Nếu bạn không yêu cầu điều này, bạn có thể bỏ qua email này.',
  },
  emailChangedNotice: {
    subject: 'Đã có yêu cầu địa chỉ email mới cho tài khoản của bạn',
    heading: 'Đã có yêu cầu địa chỉ email mới',
    intro: 'Đã có yêu cầu thay đổi địa chỉ email trên tài khoản NAFRI của bạn thành {{email}}.',
    warning: 'Nếu đây không phải là bạn, hãy đổi mật khẩu ngay lập tức và liên hệ bộ phận hỗ trợ.',
    recovery: 'Nếu bạn không yêu cầu thay đổi này, hãy liên hệ {{support}} để chúng tôi hoàn tác thay đổi.',
  },
};
