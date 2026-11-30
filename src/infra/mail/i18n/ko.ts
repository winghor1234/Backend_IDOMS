import type { MailStrings } from '@/infra/mail/i18n/en';

export const ko: MailStrings = {
  common: {
    expiresOn: '이 링크는 {{expires}}에 만료되며 한 번만 사용할 수 있습니다.',
    buttonFallback: '버튼이 작동하지 않는 경우, 아래 링크를 복사하여 브라우저에 붙여넣으세요:',
    footerAutomated: '이 메일은 NAFRI에서 자동으로 발송되었습니다 — 회신하지 마세요.',
  },
  invite: {
    subjectOwner: 'NAFRI에서 {{org}} 설정하기',
    subjectMember: '{{org}}에 초대되었습니다',
    headingOwner: '{{org}} 설정',
    headingMember: '{{org}}에 참가',
    introOwnerBy: '{{name}}님이 NAFRI에서 {{org}}을(를) 설정하도록 회원님을 초대했습니다.',
    introOwner: 'NAFRI에서 {{org}}을(를) 설정하도록 초대되었습니다.',
    introMemberBy: '{{name}}님이 NAFRI의 {{org}}에 참가하도록 회원님을 초대했습니다.',
    introMember: 'NAFRI의 {{org}}에 참가하도록 초대되었습니다.',
    cta: '비밀번호를 설정하고 로그인하기',
    ignore: '이 초대를 예상하지 못했다면, 이 메일을 무시하셔도 됩니다.',
  },
  passwordReset: {
    subject: '비밀번호 재설정',
    heading: '비밀번호 재설정',
    intro: 'NAFRI 계정의 비밀번호 재설정 요청을 받았습니다.',
    cta: '비밀번호 재설정하기',
    ignore: '이 요청을 하지 않으셨다면, 이 메일을 무시하셔도 됩니다 — 비밀번호는 변경되지 않습니다.',
  },
  emailChangeVerify: {
    subject: '새 이메일 주소 확인',
    heading: '새 이메일 주소 확인',
    intro: 'NAFRI 계정의 이메일 변경을 완료하려면 이 주소를 확인하세요.',
    cta: '새 이메일 확인하기',
    expires: '이 링크는 24시간 후 만료됩니다.',
    ignore: '이 요청을 하지 않으셨다면, 이 메일을 무시하셔도 됩니다.',
  },
  emailChangedNotice: {
    subject: '계정에 새 이메일 주소가 요청되었습니다',
    heading: '새 이메일 주소가 요청되었습니다',
    intro: 'NAFRI 계정의 이메일 주소를 {{email}}(으)로 변경하는 요청이 있었습니다.',
    warning: '본인이 요청하지 않았다면, 즉시 비밀번호를 변경하고 지원팀에 문의하세요.',
    recovery: '이 변경을 요청하지 않으셨다면 {{support}}로 문의해 주시면 변경 사항을 취소해 드릴 수 있습니다.',
  },
};
