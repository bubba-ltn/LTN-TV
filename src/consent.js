// The first-run agreement (renderer/agree.html): YouTube API Services policy III.A wants users to agree to a privacy policy before they use the app,
// and to be told that using it binds them to the YouTube Terms of Service. Until then the player page is never loaded, so no other site is contacted.

/** Raise this when the terms or the privacy notice change enough that everyone should be asked again (and update the text in agree.html). */
const TERMS_VERSION = 2; // 2: LTN TV's own Terms of Service were added

/** The only documents the agreement screen can open (in the system browser). It names one; it never gives an address. */
const LEGAL_LINKS = {
  terms: "https://tv.lovethynerd.com/terms/",
  privacy: "https://ltn-tv-admin.ltn-tv-admin.workers.dev/privacy",
  youtube: "https://www.youtube.com/t/terms",
  google: "https://policies.google.com/privacy",
};

/** The only messages from a page that the app acts on before the user has agreed. */
const BEFORE_AGREEING = new Set(["agree", "open-legal", "quit"]);

const hasAgreed = (settings) => Number.isInteger(settings.agreedTerms) && settings.agreedTerms >= TERMS_VERSION;

module.exports = { TERMS_VERSION, LEGAL_LINKS, BEFORE_AGREEING, hasAgreed };
