/**
 * The SHAPE every other locale is checked against. Deliberately NOT `as const` — that
 * would widen each value into a string *literal* type and force every translation to
 * be character-identical to the English, which is the opposite of the point.
 *
 * `{{token}}` placeholders are filled by `interpolate()` in `./index.ts`.
 */
export const en = {
  common: {
    expiresOn: 'This link expires on {{expires}} and can only be used once.',
    buttonFallback: "If the button doesn't work, copy and paste this link into your browser:",
    footerAutomated: 'This is an automated message from NAFRI — please do not reply.',
  },
  invite: {
    subjectOwner: 'Set up {{org}} on NAFRI',
    subjectMember: "You're invited to join {{org}}",
    headingOwner: 'Set up {{org}}',
    headingMember: 'Join {{org}}',
    introOwnerBy: '{{name}} invited you to set up {{org}} on NAFRI.',
    introOwner: 'You have been invited to set up {{org}} on NAFRI.',
    introMemberBy: '{{name}} invited you to join {{org}} on NAFRI.',
    introMember: 'You have been invited to join {{org}} on NAFRI.',
    cta: 'Choose a password and sign in',
    ignore: "If you weren't expecting this invitation, you can safely ignore this email.",
  },
  passwordReset: {
    subject: 'Reset your password',
    heading: 'Reset your password',
    intro: 'We received a request to reset the password on your NAFRI account.',
    cta: 'Reset your password',
    ignore:
      "If you didn't request this, you can safely ignore this email — your password will not change.",
  },
  emailChangeVerify: {
    subject: 'Confirm your new email address',
    heading: 'Confirm your new email address',
    intro: 'Confirm this address to finish changing the email on your NAFRI account.',
    cta: 'Confirm new email',
    expires: 'This link expires in 24 hours.',
    ignore: "If you didn't request this, you can safely ignore this email.",
  },
  emailChangedNotice: {
    subject: 'A new email address was requested for your account',
    heading: 'A new email address was requested',
    intro: 'A change of the email address on your NAFRI account to {{email}} was requested.',
    warning: "If this wasn't you, change your password immediately and contact support.",
    recovery: 'If you did not request this, contact {{support}} and we can undo the change.',
  },
};

/** Every locale catalogue must satisfy this. A missing key is a COMPILE error. */
export type MailStrings = typeof en;
