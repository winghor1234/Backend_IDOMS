import type { MailStrings } from '@/infra/mail/i18n/en';

export const zh: MailStrings = {
  common: {
    expiresOn: '此链接将于 {{expires}} 过期，且仅可使用一次。',
    buttonFallback: '如果按钮无法使用，请复制以下链接并粘贴到浏览器中：',
    footerAutomated: '这是来自 NAFRI 的自动邮件 — 请勿回复。',
  },
  invite: {
    subjectOwner: '在 NAFRI 上设置 {{org}}',
    subjectMember: '邀请您加入 {{org}}',
    headingOwner: '设置 {{org}}',
    headingMember: '加入 {{org}}',
    introOwnerBy: '{{name}} 邀请您在 NAFRI 上设置 {{org}}。',
    introOwner: '您已受邀在 NAFRI 上设置 {{org}}。',
    introMemberBy: '{{name}} 邀请您加入 NAFRI 上的 {{org}}。',
    introMember: '您已受邀加入 NAFRI 上的 {{org}}。',
    cta: '设置密码并登录',
    ignore: '如果您并未预期收到此邀请，可以放心忽略这封邮件。',
  },
  passwordReset: {
    subject: '重置您的密码',
    heading: '重置您的密码',
    intro: '我们收到了重置您 NAFRI 账户密码的请求。',
    cta: '重置密码',
    ignore: '如果这不是您本人操作，可以放心忽略这封邮件 — 您的密码不会更改。',
  },
  emailChangeVerify: {
    subject: '确认您的新邮箱地址',
    heading: '确认您的新邮箱地址',
    intro: '确认此地址以完成更改您 NAFRI 账户的邮箱。',
    cta: '确认新邮箱',
    expires: '此链接将在 24 小时后过期。',
    ignore: '如果这不是您本人操作，可以放心忽略这封邮件。',
  },
  emailChangedNotice: {
    subject: '您的账户申请了新的邮箱地址',
    heading: '已申请新的邮箱地址',
    intro: '有人请求将您 NAFRI 账户的邮箱地址更改为 {{email}}。',
    warning: '如果这不是您本人操作，请立即更改密码并联系客服。',
    recovery: '如果这不是您本人的请求，请联系 {{support}}，我们可以撤销此更改。',
  },
};
