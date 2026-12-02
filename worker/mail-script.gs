// Google Apps Script mailer. Sends from the Google account that owns the script (prcpeptides@gmail.com).
// Change TOKEN to any long random text, and use the same text as the MAIL_TOKEN secret in Cloudflare.
const TOKEN = "PASTE-A-LONG-RANDOM-TEXT-HERE";

function doPost(e) {
  try {
    const m = JSON.parse(e.postData.contents);
    if (m.token !== TOKEN) return ContentService.createTextOutput("no");
    const opts = { name: m.name || "Peptide Resource Center" };
    if (m.replyTo) opts.replyTo = m.replyTo;
    if (m.html) opts.htmlBody = m.html;
    GmailApp.sendEmail(m.to, m.subject, m.text || "Open this email in an HTML viewer.", opts);
    return ContentService.createTextOutput("ok");
  } catch (err) {
    return ContentService.createTextOutput("error");
  }
}
