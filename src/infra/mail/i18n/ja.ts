import type { MailStrings } from '@/infra/mail/i18n/en';

export const ja: MailStrings = {
  common: {
    expiresOn: 'このリンクは{{expires}}に失効し、一度しか使用できません。',
    buttonFallback: 'ボタンが機能しない場合は、以下のリンクをコピーしてブラウザに貼り付けてください:',
    footerAutomated: 'これはNAFRIからの自動送信メールです — 返信しないでください。',
  },
  invite: {
    subjectOwner: 'NAFRIで{{org}}を設定',
    subjectMember: '{{org}}への参加に招待されました',
    headingOwner: '{{org}}を設定',
    headingMember: '{{org}}に参加',
    introOwnerBy: '{{name}}さんがNAFRIで{{org}}を設定するようあなたを招待しました。',
    introOwner: 'NAFRIで{{org}}を設定するよう招待されました。',
    introMemberBy: '{{name}}さんがNAFRIの{{org}}への参加にあなたを招待しました。',
    introMember: 'NAFRIの{{org}}への参加に招待されました。',
    cta: 'パスワードを設定してサインイン',
    ignore: 'この招待に心当たりがない場合は、このメールを無視していただいて問題ありません。',
  },
  passwordReset: {
    subject: 'パスワードの再設定',
    heading: 'パスワードの再設定',
    intro: 'NAFRIアカウントのパスワード再設定リクエストを受け付けました。',
    cta: 'パスワードを再設定',
    ignore:
      'このリクエストに心当たりがない場合は、このメールを無視していただいて問題ありません — パスワードは変更されません。',
  },
  emailChangeVerify: {
    subject: '新しいメールアドレスの確認',
    heading: '新しいメールアドレスの確認',
    intro: 'NAFRIアカウントのメールアドレス変更を完了するには、このアドレスを確認してください。',
    cta: '新しいメールアドレスを確認',
    expires: 'このリンクは24時間で失効します。',
    ignore: 'このリクエストに心当たりがない場合は、このメールを無視していただいて問題ありません。',
  },
  emailChangedNotice: {
    subject: 'アカウントの新しいメールアドレスがリクエストされました',
    heading: '新しいメールアドレスがリクエストされました',
    intro: 'NAFRIアカウントのメールアドレスを{{email}}に変更するリクエストがありました。',
    warning: 'これに心当たりがない場合は、直ちにパスワードを変更し、サポートにお問い合わせください。',
    recovery: 'この変更に心当たりがない場合は、{{support}} までご連絡いただければ変更を取り消すことができます。',
  },
};
