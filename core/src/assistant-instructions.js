export function ownerSetupLink(discovery) {
  if (!discovery.owner_setup_url) throw Error('This vault has no public setup link.');
  return { owner_setup_url: discovery.owner_setup_url };
}
export function websiteFormLink(discovery) {
  if (!discovery.private_form_url) throw Error('This vault has no private website form link.');
  return {
    private_form_url: discovery.private_form_url,
    document_upload: discovery.profiles.includes('document-upload-form'),
    ...(discovery.profiles.includes('id-number-form') ? { id_number: true } : {}),
    ...(discovery.profiles.includes('membership-form') ? { membership_number: true } : {}),
  };
}
export function saveLinkTypes(info) {
  if (!info.profiles.includes('private-save-link')) return [];
  const types = [...(info.save_detail_types ?? [])];
  if (info.profiles.includes('payment-method-setup') && info.operations.includes('payments.save_method'))
    types.push('payment_method');
  return types;
}

export function instructionsForProvider(origin, discovery) {
  if (origin === undefined)
    return [
      'If I want to set up several details, invite me to open My details and choose Set up private details. Let me skip and continue our conversation.',
      'When a task needs a private detail, ask whether I want to save it in aVault. Tell me which detail the task needs and why. I can open aVault on my phone or computer, choose My details and add the detail.',
      'Keep private values, documents, recovery keys and merchant setup links out of our chat. Wait for me to tell you when I am done. Saving a detail gives no permission to send it, log into an account or make a purchase.',
      'If you need to use a detail, ask me to complete the step privately or show me a separate approval from a vault tool I have connected. If I decline, stop that step.',
    ].join('\n\n');
  const types = saveLinkTypes(discovery);
  if (!types.length && !discovery.private_form_url && !discovery.owner_setup_url)
    throw Error('This provider does not offer private chat links. Check its agent connection options.');
  const base = new URL(origin).origin;
  const links = types.map((type) => new URL('/save/' + type, base).href);
  return [
    'Use ' +
      base +
      ' as my vault. When a task needs a private detail, ask whether I want to save it there. Keep private values, documents, recovery keys and merchant setup links out of our chat.',
    'If you have a paired aVault tool for the task, show me its review link and wait for its result. Ask only for details needed for this task.',
    discovery.profiles.includes('setup-invitation') &&
      discovery.operations.includes('vault.request_setup') &&
      'If we are paired and I choose general setup, use request_setup when available. I can send a ready reply even if I save nothing. Wait for that reply or for me to continue in chat.',
    discovery.owner_setup_url &&
      'For first-time setup, offer this link unchanged and give me the option to skip. I choose what to save and tell you when I’m ready.\n' +
        discovery.owner_setup_url,
    links.length > 0 &&
      'To save a detail privately, send its matching link in this chat and tell me why the task needs it. I can add or edit the detail in my browser and return here with a ready reply. Wait for my reply before continuing.',
    links.join('\n'),
    discovery.private_form_url && discovery.profiles.includes('id-number-form') &&
      'If a website needs an ID number, tell me which organization needs it and why. Let me choose my ID and review the full number and destination in my vault. Keep the number out of chat.',
    discovery.private_form_url &&
      discovery.profiles.includes('membership-form') &&
      'If a booking needs a membership number, ask me to choose the membership in my vault and review the booking website. Keep the number out of chat.',
    discovery.private_form_url &&
      discovery.profiles.includes('document-upload-form') &&
      'If a website needs a document, ask me to choose and send it from my vault. Keep file names and attachments out of this chat.',
    discovery.private_form_url &&
      'For a website form, tell me the website and why it needs the fields. I choose the form in my vault and decide whether to send it. Wait for me to tell you the outcome. Offer this link unchanged.\n' +
        discovery.private_form_url,
    'Saving a detail gives no permission to send it, log into an account or make a purchase. If I decline or the vault cannot do the next step, leave that step pending.',
  ]
    .filter(Boolean)
    .join('\n\n');
}
