/**
 * Ghost Room Detector — v3.0 (English, hardened)
 *
 * Scans meeting room calendars via an admin account, detects meetings where
 * every participant is working from home (full-day OR half-day), and alerts
 * the organizer.
 * ════════════════════════════════════════════════════════════════
 *  INITIAL SETUP
 * ════════════════════════════════════════════════════════════════
 *
 *  1. Open script.google.com and create a new project.
 *  2. Paste this entire file.
 *  3. In the "Services" menu (+ icon in the left sidebar), add the
 *     "Google Calendar API" advanced service. THIS IS REQUIRED — the script
 *     uses Calendar.Events.list() which only exists when this service is
 *     enabled. Without it you'll get "ReferenceError: Calendar is not defined".
 *  4. Fill in the values in CONFIG below:
 *       - ADMIN_EMAIL : the Google Workspace admin account email
 *       - DOMAIN      : your domain (e.g. "your-domain.com")
 *  5. Run setupTrigger() once to schedule the script.
 *  6. On first execution, authorize the requested permissions
 *     (read calendars, send emails).
 *
 *  IMPORTANT (GDPR / employee monitoring):
 *  Tracking who is WFH is personal data processing. Before deploying,
 *  make sure you have: a legal basis, a transparency notice to employees,
 *  and ideally a DPIA. Keep retention of script logs short.
 *
 * ════════════════════════════════════════════════════════════════
 *
 *  NOTE: Private values (admin account, company domain, room resource
 *  email addresses, branding) have been removed from this public version
 *  and replaced with placeholders. Fill in your own values below.
 *
 * ════════════════════════════════════════════════════════════════
 */

// ============================================================
//  CONFIGURATION  ← FILL IN
// ============================================================
const CONFIG = {
  // ── Admin account ─────────────────────────────────────────
  // Email of the Google Workspace account that runs this script.
  // This account must have domain-wide delegation to read other users'
  // calendars.
  ADMIN_EMAIL: "YOUR_ADMIN@your-domain.com",   // ← edit me

  // Company domain (used to filter human participants and reject
  // external organizers as recipients of alerts).
  DOMAIN: "your-domain.com",                     // ← edit me

  // ── Meeting rooms ─────────────────────────────────────────
  // Google Calendar resource emails for each room.
  // Where to find them:
  //   Google Admin Console → Apps → Google Workspace
  //   → Calendar → Resources → click on the room → "Resource email address"
  //   Usual format: your-domain.com_XXXX@resource.calendar.google.com
  //
  // The real room addresses have been removed from this public version.
  // Add one line per room you want to monitor.
  ROOM_CALENDARS: {
    // ── Floor 2 ──────────────────────────────────────────────
    "Room A (Floor 2)": "ROOM_EMAIL_A@resource.calendar.google.com",
    "Room B (Floor 2)": "ROOM_EMAIL_B@resource.calendar.google.com",

    // ── Floor 3 ──────────────────────────────────────────────
    "Room C (Floor 3)": "ROOM_EMAIL_C@resource.calendar.google.com",
    "Room D (Floor 3)": "ROOM_EMAIL_D@resource.calendar.google.com",

    // ── Floor 5 ──────────────────────────────────────────────
    "Room E (Floor 5)": "ROOM_EMAIL_E@resource.calendar.google.com",
  },

  // ── Detection window ──────────────────────────────────────
  // "rest_of_day" = scan from now until 23:59 today (recommended for a
  //                 single morning run at e.g. 9 AM)
  // "lookahead"   = scan from now to now + LOOKAHEAD_MINUTES (legacy mode,
  //                 useful if you want to run every 30 min for last-minute alerts)
  SCAN_MODE: "rest_of_day",
  LOOKAHEAD_MINUTES: 120,

  // ── Remote-work keywords ──────────────────────────────────
  // Event titles (full-day or half-day) recognized as WFH.
  REMOTE_KEYWORDS: ["remote working", "remote", "télétravail", "teletravail", "wfh", "home", "work from home"],

  // ── Anti-duplicate ────────────────────────────────────────
  // Minimum delay (in minutes) between two alerts for the same meeting.
  ALERT_COOLDOWN_MINUTES: 60,

  // Properties older than this many days are pruned each run.
  PROPERTY_TTL_DAYS: 7,

  // ── Behavior on access denied ─────────────────────────────
  // If a participant's calendar can't be read:
  //   "unknown" → meeting is NOT flagged (safe default, but may miss cases)
  //   "remote"  → assume remote (will alert more often, may produce false positives)
  //   "office"  → assume in office (legacy v2 behavior — never alerts; not recommended)
  ON_CALENDAR_DENIED: "unknown",

  // ── Branding ──────────────────────────────────────────────
  // Logo shown at the top of the alert email. Must be a publicly accessible
  // direct image URL (PNG preferred). Set to "" to disable.
  LOGO_URL: "",                          // ← optional: your logo URL
  BRAND_NAME: "Your Company",            // ← edit me

  // ── Simulation mode ───────────────────────────────────────
  // true  = force every participant to "remote" (for testing without real data)
  // false = read real calendars
  SIMULATE_ALL_REMOTE: false,
};

// ============================================================
//  MAIN ENTRY POINT
// ============================================================

function checkGhostMeetings() {
  const now = new Date();

  let windowEnd;
  if (CONFIG.SCAN_MODE === "rest_of_day") {
    windowEnd = new Date(now);
    windowEnd.setHours(23, 59, 59, 999);
  } else {
    windowEnd = new Date(now.getTime() + CONFIG.LOOKAHEAD_MINUTES * 60 * 1000);
  }

  Logger.log(`=== Ghost Room Detector v3.0 — ${now.toLocaleString("en-GB")} ===`);
  Logger.log(`Window: ${now.toLocaleTimeString("en-GB")} → ${windowEnd.toLocaleTimeString("en-GB")} (mode: ${CONFIG.SCAN_MODE})`);

  pruneOldAlertProperties();

  const roomEmails = Object.values(CONFIG.ROOM_CALENDARS).map(e => e.toLowerCase());
  let totalFound = 0;

  for (const [roomName, roomEmail] of Object.entries(CONFIG.ROOM_CALENDARS)) {
    if (roomEmail.startsWith("ROOM_EMAIL_") || roomEmail.startsWith("EMAIL_SALLE_")) {
      Logger.log(`[SKIP] ${roomName}: email not configured, skipping.`);
      continue;
    }

    let roomCalendar;
    try {
      roomCalendar = CalendarApp.getCalendarById(roomEmail);
      if (!roomCalendar) throw new Error("calendar not found");
    } catch (e) {
      Logger.log(`[ERROR] Cannot access "${roomName}" (${roomEmail}): ${e.message}`);
      continue;
    }

    const events = roomCalendar.getEvents(now, windowEnd).filter(e => !e.isAllDayEvent());
    Logger.log(`\n🏢 Room: ${roomName} — ${events.length} meeting(s)`);

    events.forEach(event => {
      totalFound++;
      try {
        analyzeEvent(event, roomName, roomEmails);
      } catch (e) {
        Logger.log(`  [ERROR] Failed to analyze event: ${e.message}`);
      }
    });
  }

  if (totalFound === 0) Logger.log("\nNo upcoming meetings in any room.");
}

// ============================================================
//  EVENT ANALYSIS
// ============================================================

function analyzeEvent(event, roomName, allRoomEmails) {
  const safeTitle = sanitizeForLog(event.getTitle());
  const startTime = event.getStartTime();
  const endTime = event.getEndTime();

  const creators = event.getCreators() || [];
  if (creators.length === 0) {
    Logger.log(`\n  --- "${safeTitle}" — no creator found, skipping. ---`);
    return;
  }
  const organizer = creators[0];

  // Reject external organizers (info-disclosure protection)
  if (!organizer.toLowerCase().endsWith("@" + CONFIG.DOMAIN.toLowerCase())) {
    Logger.log(`\n  --- "${safeTitle}" — external organizer (${hashEmail(organizer)}), skipping. ---`);
    return;
  }

  Logger.log(`\n  --- "${safeTitle}" at ${startTime.toLocaleTimeString("en-GB")} (${roomName}) ---`);
  Logger.log(`  Organizer: ${hashEmail(organizer)}`);

  // Human guests = guests that are NOT a known room resource email.
  // We no longer filter by display-name keywords (false positives on real names).
  const humanGuests = event.getGuestList(true).filter(g => {
    const email = (g.getEmail() || "").toLowerCase();
    if (!email) return false;
    if (allRoomEmails.includes(email)) return false;
    // Filter out resource calendars by suffix as a safety net
    if (email.endsWith("@resource.calendar.google.com")) return false;
    return true;
  });

  // The organizer is always included (they're not in getGuestList)
  const allHumans = [{ email: organizer, role: "organizer" }];
  humanGuests.forEach(g => {
    if (g.getEmail().toLowerCase() !== organizer.toLowerCase()) {
      allHumans.push({ email: g.getEmail(), role: "invitee" });
    }
  });

  if (allHumans.length === 0) {
    Logger.log("  No human participant detected. Skipped.");
    return;
  }

  Logger.log(`  Participants (${allHumans.length}):`);

  let allRemote = true;
  let anyUnknown = false;
  const statuses = [];

  for (const person of allHumans) {
    const status = getPersonStatus(person.email, startTime, endTime);
    statuses.push({ ...person, status });
    Logger.log(`    [${status.toUpperCase()}] ${hashEmail(person.email)} (${person.role})`);
    if (status !== "remote") allRemote = false;
    if (status === "unknown") anyUnknown = true;
  }

  const remoteCount = statuses.filter(s => s.status === "remote").length;
  Logger.log(`  Result: ${remoteCount}/${allHumans.length} remote`);

  if (allRemote) {
    Logger.log("  ⚠️  ALL remote → alert sent!");
    sendAlert(event, organizer, allHumans, roomName);
  } else if (anyUnknown && remoteCount + statuses.filter(s => s.status === "unknown").length === allHumans.length) {
    Logger.log("  ℹ️  Some participants unknown (calendar access denied). No alert sent (safe default).");
  } else {
    Logger.log("  ✓ At least one participant is in the office. No alert.");
  }
}

// ============================================================
//  REMOTE DETECTION (minute-precision overlap)
// ============================================================

/**
 * Returns one of: "remote", "office", "unknown"
 *
 * A person is "remote" for a meeting if their calendar contains an event
 * matching REMOTE_KEYWORDS whose time range fully overlaps the meeting's
 * time range. Both full-day and half-day events are handled by the same
 * overlap test — no hour-bucket logic.
 */
function getPersonStatus(email, meetingStart, meetingEnd) {
  if (CONFIG.SIMULATE_ALL_REMOTE) {
    Logger.log(`      → [SIMULATION] forced remote`);
    return "remote";
  }

  const dayStart = new Date(meetingStart);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(meetingStart);
  dayEnd.setHours(23, 59, 59, 999);

  // Use the Advanced Calendar Service (REST API) instead of CalendarApp.
  // CalendarApp.getCalendarById returns null for calendars not in the user's
  // subscription list, even if the user has permission to read them. The
  // REST API has no such restriction — it only checks ACLs.
  let response;
  try {
    response = Calendar.Events.list(email, {
      timeMin: dayStart.toISOString(),
      timeMax: dayEnd.toISOString(),
      singleEvents: true,
      orderBy: "startTime",
      maxResults: 50,
    });
  } catch (e) {
    // 404 = calendar doesn't exist; 403 = no permission; 401 = auth issue
    Logger.log(`      → Cannot read calendar for ${hashEmail(email)}: ${e.message} — treating as ${CONFIG.ON_CALENDAR_DENIED}`);
    return CONFIG.ON_CALENDAR_DENIED;
  }

  const items = (response && response.items) || [];

  for (const ev of items) {
    const evTitle = (ev.summary || "").toLowerCase();
    if (!CONFIG.REMOTE_KEYWORDS.some(k => evTitle.includes(k.toLowerCase()))) continue;

    // All-day events have `start.date` (YYYY-MM-DD) instead of `start.dateTime`.
    const isAllDay = !!(ev.start && ev.start.date);

    if (isAllDay) {
      Logger.log(`      → Remote (all-day): "${sanitizeForLog(ev.summary)}"`);
      return "remote";
    }

    // Timed event: must FULLY cover the meeting time range.
    const remoteStart = new Date(ev.start.dateTime).getTime();
    const remoteEnd   = new Date(ev.end.dateTime).getTime();
    const mStart      = meetingStart.getTime();
    const mEnd        = meetingEnd.getTime();

    if (remoteStart <= mStart && remoteEnd >= mEnd) {
      Logger.log(`      → Remote (covers meeting): "${sanitizeForLog(ev.summary)}"`);
      return "remote";
    }
  }

  return "office";
}

// ============================================================
//  ALERT EMAIL
// ============================================================

function sendAlert(event, organizerEmail, allHumans, roomName) {
  const eventKey = `alerted_${event.getId()}`;
  const props = PropertiesService.getScriptProperties();
  const lastAlerted = props.getProperty(eventKey);

  if (lastAlerted) {
    const minutesSince = (new Date() - new Date(lastAlerted)) / 60000;
    if (minutesSince < CONFIG.ALERT_COOLDOWN_MINUTES) {
      Logger.log(`  → Alert already sent ${Math.round(minutesSince)} min ago. Skipped.`);
      return;
    }
  }

  // Defense in depth: only ever send to internal addresses.
  if (!organizerEmail.toLowerCase().endsWith("@" + CONFIG.DOMAIN.toLowerCase())) {
    Logger.log(`  → Refusing to email external organizer.`);
    return;
  }

  const safeTitle = sanitizeForEmail(event.getTitle());
  const safeRoom  = sanitizeForEmail(roomName);
  const subject   = `🏢 Ghost room detected: "${sanitizeForSubject(event.getTitle())}" — ${sanitizeForSubject(roomName)}`;
  const startStr  = event.getStartTime().toLocaleString("en-GB");
  const endStr    = event.getEndTime().toLocaleString("en-GB");
  const calendarUrl = buildCalendarEventUrl(event.getId(), organizerEmail);

  // ── Plaintext fallback ────────────────────────────────────
  const participantsList = allHumans
    .map(p => `  • ${sanitizeForEmail(p.email)} (${p.role})`)
    .join("\n");

  const plainBody = `Hello,

The Ghost Room Detector found a meeting where every participant appears to be working from home, while a physical meeting room is booked.

MEETING
Title     : ${safeTitle}
Room      : ${safeRoom}
Start     : ${startStr}
End       : ${endStr}
Organizer : ${sanitizeForEmail(organizerEmail)}

PARTICIPANTS DETECTED AS REMOTE
${participantsList}

Open in Calendar: ${calendarUrl}

If this meeting is fully remote, please release the room so colleagues on-site can use it.

— Ghost Room Detector`;

  // ── HTML body ─────────────────────────────────────────────
  const participantsHtml = allHumans
    .map(p => `<li style="margin: 4px 0; color: #444;">${escapeHtml(p.email)} <span style="color: #888; font-size: 13px;">(${escapeHtml(p.role)})</span></li>`)
    .join("");

  const logoBlock = CONFIG.LOGO_URL
    ? `<div style="text-align: center; padding: 24px 0 16px;">
         <img src="${escapeHtml(CONFIG.LOGO_URL)}" alt="${escapeHtml(CONFIG.BRAND_NAME)}" width="56" height="56" style="display: inline-block; border-radius: 8px;">
       </div>`
    : "";

  const htmlBody = `<!DOCTYPE html>
<html>
<body style="margin: 0; padding: 0; background-color: #f5f5f7; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color: #f5f5f7;">
    <tr>
      <td align="center" style="padding: 24px 16px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width: 600px; background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.06);">
          <tr>
            <td>
              ${logoBlock}
              <div style="padding: 0 32px 8px;">
                <h1 style="margin: 0 0 8px; font-size: 20px; font-weight: 600; color: #1a1a1a;">🏢 Ghost room detected</h1>
                <p style="margin: 0 0 24px; color: #555; font-size: 15px; line-height: 1.5;">
                  Every participant in this meeting appears to be working from home, but a physical meeting room is booked.
                </p>

                <div style="background-color: #fafafa; border: 1px solid #eaeaea; border-radius: 8px; padding: 16px 20px; margin-bottom: 20px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size: 14px; color: #333;">
                    <tr><td style="padding: 4px 0; color: #888; width: 90px;">Title</td><td style="padding: 4px 0; font-weight: 500;">${escapeHtml(safeTitle)}</td></tr>
                    <tr><td style="padding: 4px 0; color: #888;">Room</td><td style="padding: 4px 0; font-weight: 500;">${escapeHtml(safeRoom)}</td></tr>
                    <tr><td style="padding: 4px 0; color: #888;">Start</td><td style="padding: 4px 0;">${escapeHtml(startStr)}</td></tr>
                    <tr><td style="padding: 4px 0; color: #888;">End</td><td style="padding: 4px 0;">${escapeHtml(endStr)}</td></tr>
                    <tr><td style="padding: 4px 0; color: #888;">Organizer</td><td style="padding: 4px 0;">${escapeHtml(organizerEmail)}</td></tr>
                  </table>
                </div>

                <h2 style="margin: 0 0 8px; font-size: 15px; font-weight: 600; color: #1a1a1a;">Participants detected as remote</h2>
                <ul style="margin: 0 0 24px; padding-left: 20px; font-size: 14px;">
                  ${participantsHtml}
                </ul>

                <div style="text-align: center; margin: 24px 0 8px;">
                  <a href="${escapeHtml(calendarUrl)}" style="display: inline-block; background-color: #1a73e8; color: #ffffff; text-decoration: none; padding: 10px 24px; border-radius: 6px; font-size: 14px; font-weight: 500;">Open in Calendar</a>
                </div>

                <p style="margin: 16px 0 24px; color: #666; font-size: 13px; line-height: 1.5; text-align: center;">
                  If this meeting is fully remote, please release the room so colleagues on-site can use it.
                </p>
              </div>

              <div style="border-top: 1px solid #eaeaea; padding: 16px 32px; text-align: center; color: #999; font-size: 12px;">
                Sent automatically by the Ghost Room Detector
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  MailApp.sendEmail({
    to: organizerEmail,
    subject: subject,
    body: plainBody,
    htmlBody: htmlBody,
    name: `${CONFIG.BRAND_NAME} Ghost Room Detector`,
  });
  props.setProperty(eventKey, new Date().toISOString());
  Logger.log(`  ✓ Email sent to: ${hashEmail(organizerEmail)}`);
}

/**
 * Builds a Google Calendar URL that opens the event when clicked.
 * The eid parameter is base64(eventId + " " + organizerEmail), URL-safe encoded.
 */
function buildCalendarEventUrl(eventId, organizerEmail) {
  // Strip "@google.com" suffix that some event IDs have
  const cleanId = eventId.replace(/@google\.com$/, "");
  const raw = `${cleanId} ${organizerEmail}`;
  const eid = Utilities.base64EncodeWebSafe(raw).replace(/=+$/, "");
  return `https://calendar.google.com/calendar/event?eid=${eid}`;
}

/**
 * HTML-escape a string for safe inclusion in email markup.
 * Critical for any user-controlled value (event titles, emails, etc).
 */
function escapeHtml(s) {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ============================================================
//  SANITIZATION & PRIVACY HELPERS
// ============================================================

/**
 * Stricter sanitization for email subject lines: strips angle brackets,
 * control characters, zero-width characters, and bidirectional overrides
 * that could be abused to spoof the subject. Collapses whitespace and
 * caps length (subjects over ~78 chars get truncated by some clients
 * anyway, but we allow up to 150 for context).
 */
function sanitizeForSubject(s) {
  if (!s) return "";
  return String(s)
    .replace(/[\r\n\t\x00-\x1F\x7F]/g, " ")              // control chars
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "")  // zero-width + bidi
    .replace(/[<>]/g, "")                                 // angle brackets
    .replace(/\s+/g, " ")                                 // collapse whitespace
    .trim()
    .slice(0, 150);
}

/**
 * Strips control characters and limits length, for log lines.
 */
function sanitizeForLog(s) {
  if (!s) return "";
  return String(s).replace(/[\r\n\t\x00-\x1F\x7F]/g, " ").slice(0, 200);
}

/**
 * Strips control characters that could be used for header/body injection
 * in plaintext emails. Also collapses long strings.
 */
function sanitizeForEmail(s) {
  if (!s) return "";
  return String(s)
    .replace(/[\r\n\x00-\x1F\x7F]/g, " ")  // remove CR/LF/control chars
    .slice(0, 500);
}

/**
 * Returns a short non-reversible hash of an email for log lines, to avoid
 * writing plaintext personal data into Apps Script execution logs.
 */
function hashEmail(email) {
  if (!email) return "(none)";
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email.toLowerCase());
  const hex = bytes.map(b => ((b & 0xff) + 0x100).toString(16).slice(1)).join("");
  return `user_${hex.slice(0, 8)}`;
}

// ============================================================
//  PROPERTIES CLEANUP
// ============================================================

function pruneOldAlertProperties() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  const cutoff = Date.now() - CONFIG.PROPERTY_TTL_DAYS * 24 * 60 * 60 * 1000;
  let pruned = 0;
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith("alerted_")) continue;
    const t = Date.parse(value);
    if (isNaN(t) || t < cutoff) {
      props.deleteProperty(key);
      pruned++;
    }
  }
  if (pruned > 0) Logger.log(`Pruned ${pruned} stale alert key(s).`);
}

// ============================================================
//  DIAGNOSTICS
// ============================================================

/**
 * Lists all configured room resource emails and checks access.
 * Run after filling in ROOM_CALENDARS.
 */
function debugRoomAccess() {
  Logger.log("=== Room access check ===");
  for (const [name, email] of Object.entries(CONFIG.ROOM_CALENDARS)) {
    if (email.startsWith("ROOM_EMAIL_") || email.startsWith("EMAIL_SALLE_")) {
      Logger.log(`[NOT CONFIGURED] ${name}`);
      continue;
    }
    try {
      const cal = CalendarApp.getCalendarById(email);
      Logger.log(cal ? `[OK] ${name} → ${email}` : `[NOT FOUND] ${name} → ${email}`);
    } catch (e) {
      Logger.log(`[ERROR] ${name} → ${email}: ${e.message}`);
    }
  }
}

/**
 * Tests remote detection for your own account, right now.
 */
function debugMyRemoteStatus() {
  const me = Session.getActiveUser().getEmail();
  const now = new Date();
  const status = getPersonStatus(me, now, new Date(now.getTime() + 3600000));
  Logger.log(`Status of ${hashEmail(me)} now: ${status.toUpperCase()}`);
}

// ============================================================
//  TRIGGERS
// ============================================================

function setupTrigger() {
  // Remove existing checkGhostMeetings triggers owned by the current user.
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === "checkGhostMeetings") ScriptApp.deleteTrigger(t);
  });
  // Create a daily trigger at 9 AM (in the script's timezone — set under
  // Project Settings → Time zone, e.g. "Europe/Paris").
  ScriptApp.newTrigger("checkGhostMeetings")
    .timeBased()
    .atHour(9)
    .everyDays(1)
    .create();
  Logger.log("✓ Trigger installed: daily at 9 AM (script timezone).");
}

function removeTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  Logger.log("✓ Triggers removed.");
}

function clearAlertHistory() {
  PropertiesService.getScriptProperties().deleteAllProperties();
  Logger.log("✓ Alert history cleared.");
}

function debugSendTestEmail() {
  const me = Session.getActiveUser().getEmail();

  // Fake event object — just enough for sendAlert() to work
  const fakeEvent = {
    getId: () => "test_event_id_" + Date.now() + "@google.com",
    getTitle: () => "Test Meeting <script>alert(1)</script>",  // tests HTML escaping
    getStartTime: () => new Date(Date.now() + 3600000),         // 1h from now
    getEndTime:   () => new Date(Date.now() + 5400000),         // 1h30 from now
  };

  // Fake participant list — all pointing to you so nobody else gets spammed
  const fakeHumans = [
    { email: me, role: "organizer" },
    { email: me, role: "invitee" },
  ];

  Logger.log(`Sending test email to ${me}...`);
  sendAlert(fakeEvent, me, fakeHumans, "Room C (Floor 3)");
  Logger.log("Done. Check your inbox.");
}
