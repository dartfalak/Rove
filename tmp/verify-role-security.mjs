import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright');
const { Pool } = require('/app/applet/node_modules/pg');
const { WebSocket } = require('/app/applet/node_modules/ws');

const TEST_PORT = 3199;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const LIVE_PORT_3000 = 'http://127.0.0.1:3000';
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

const RUN_TAG = Date.now();
const STUDENT_EMAIL = `sec-student-${RUN_TAG}@test-rove.local`;
const DRIVER_EMAIL = `sec-driver-${RUN_TAG}@test-rove.local`;
const UNAPPROVED_DRIVER_EMAIL = `sec-unapproved-${RUN_TAG}@test-rove.local`;
const TAMPER_STUDENT_EMAIL = `sec-tamper-s-${RUN_TAG}@test-rove.local`;
const TAMPER_DRIVER_EMAIL = `sec-tamper-d-${RUN_TAG}@test-rove.local`;

const TEST_EMAILS = [
  STUDENT_EMAIL,
  DRIVER_EMAIL,
  UNAPPROVED_DRIVER_EMAIL,
  TAMPER_STUDENT_EMAIL,
  TAMPER_DRIVER_EMAIL,
];

function makeSignedToken(payload, secret) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

async function cleanupTestData(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userRes = await client.query(
      `SELECT id FROM users WHERE lower(trim(email)) = ANY($1)`,
      [TEST_EMAILS.map((e) => e.toLowerCase())]
    );
    const userIds = userRes.rows.map((r) => r.id);

    if (userIds.length > 0) {
      const drvRes = await client.query(
        `SELECT id FROM driver_profiles WHERE user_id = ANY($1)`,
        [userIds]
      );
      const drvIds = drvRes.rows.map((r) => r.id);
      if (drvIds.length > 0) {
        await client.query(`DELETE FROM driver_locations WHERE driver_id = ANY($1)`, [drvIds]);
        await client.query(`DELETE FROM vehicles WHERE driver_id = ANY($1)`, [drvIds]);
        await client.query(`DELETE FROM driver_profiles WHERE id = ANY($1)`, [drvIds]);
      }

      const stuRes = await client.query(
        `SELECT id FROM student_profiles WHERE user_id = ANY($1)`,
        [userIds]
      );
      const stuIds = stuRes.rows.map((r) => r.id);
      if (stuIds.length > 0) {
        await client.query(`DELETE FROM student_profiles WHERE id = ANY($1)`, [stuIds]);
      }

      await client.query(`DELETE FROM users WHERE id = ANY($1)`, [userIds]);
    }

    await client.query(
      `DELETE FROM approved_driver_emails WHERE lower(trim(email)) = ANY($1)`,
      [TEST_EMAILS.map((e) => e.toLowerCase())]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const pool = new Pool({
    host: process.env.SQL_HOST,
    user: process.env.SQL_USER,
    password: process.env.SQL_PASSWORD,
    database: process.env.SQL_DB_NAME,
    port: Number(process.env.SQL_PORT || 5432),
  });

  // Start isolated test server with deterministic ephemeral AUTH_SECRET
  const serverProc = spawn('npx', ['tsx', 'server.ts'], {
    cwd: '/app/applet',
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      AUTH_SECRET: EPHEMERAL_SECRET,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serverLogs = '';
  serverProc.stdout.on('data', (d) => {
    serverLogs += d.toString();
  });
  serverProc.stderr.on('data', (d) => {
    serverLogs += d.toString();
  });

  let browser;
  const results = [];
  const consoleErrors = [];

  try {
    await waitForServer(BASE_URL);
    await waitForServer(LIVE_PORT_3000);

    // Fetch existing admin row (never altered) to mint admin token for isolated test server
    const adminRes = await pool.query(
      `SELECT id, uid, email, role FROM users WHERE role = 'admin' ORDER BY id LIMIT 1`
    );
    assert.equal(adminRes.rows.length, 1, 'Admin account must exist');
    const adminRow = adminRes.rows[0];
    const adminToken = makeSignedToken(
      { id: adminRow.id, uid: adminRow.uid, email: adminRow.email, role: 'admin' },
      EPHEMERAL_SECRET
    );

    // ---------------------------------------------------------------
    // CASE 0: OTP removal & spoofed-header rejection on live port 3000 & 3199
    // ---------------------------------------------------------------
    for (const target of [LIVE_PORT_3000, BASE_URL]) {
      const spoof1 = await fetch(`${target}/api/admin/driver-approvals`, {
        headers: { 'x-uniride-user': adminRow.uid },
      });
      assert.equal(spoof1.status, 401, `x-uniride-user spoof must fail 401 on ${target}`);

      const spoof2 = await fetch(`${target}/api/student/dashboard`, {
        headers: { 'x-rove-user': 'student-21' },
      });
      assert.equal(spoof2.status, 401, `x-rove-user spoof must fail 401 on ${target}`);

      const smsSend = await fetch(`${target}/api/auth/sms/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+923001234567' }),
      });
      const smsVerify = await fetch(`${target}/api/auth/sms/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+923001234567', code: '123456' }),
      });
      // Non-API routes in Vite fall through to index.html (not JSON 200/400 API route)
      const smsSendType = smsSend.headers.get('content-type') || '';
      const smsVerifyType = smsVerify.headers.get('content-type') || '';
      assert.ok(
        !smsSendType.includes('application/json'),
        `/api/auth/sms/send-otp JSON API must not exist on ${target}`
      );
      assert.ok(
        !smsVerifyType.includes('application/json'),
        `/api/auth/sms/verify-otp JSON API must not exist on ${target}`
      );
    }

    // Unauthenticated WebSocket ?uid= must close 1008
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws?uid=${adminRow.id}`);
      ws.on('close', (code) => {
        try {
          assert.equal(code, 1008, 'Unauthenticated WS ?uid= must be rejected with 1008');
          resolve();
        } catch (e) {
          reject(e);
        }
      });
      ws.on('error', () => {});
    });
    results.push('Case 0: OTP APIs removed, spoofed headers -> 401, unauthenticated WS -> 1008 PASS');

    // Launch headless Playwright browser
    browser = await chromium.launch({
      headless: true,
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
        '/usr/local/share/playwright-browsers/chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell',
    });

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on('pageerror', (err) => {
      if (!String(err).includes('WebSocket')) consoleErrors.push(`pageerror: ${err.message}`);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (!txt.includes('WebSocket') && !txt.includes('403') && !txt.includes('401') && !txt.includes('409')) {
          consoleErrors.push(`console.error: ${txt}`);
        }
      }
    });

    // Verify live port 3000 WelcomeAuth has zero OTP elements
    await page.goto(LIVE_PORT_3000, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Continue as Student/i }).click();
    await page.getByRole('button', { name: 'Sign Up' }).click();
    const liveHtml = await page.content();
    assert.ok(!/Send OTP|Verify OTP|Verify Email|6-digit/i.test(liveHtml), 'Zero OTP UI on port 3000');

    // ---------------------------------------------------------------
    // CASE 1: Student registers via Student Registration UI (no OTP)
    // ---------------------------------------------------------------
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Continue as Student/i }).click();
    await page.getByRole('button', { name: 'Sign Up' }).click();

    await page.getByPlaceholder('Enter full name').fill('Test Security Student');
    await page.getByPlaceholder('Enter student ID number').fill(`FA24-BCS-${String(RUN_TAG).slice(-4)}`);
    await page.getByTestId('registration-phone-input').fill('+92 300 1112233');
    await page.getByPlaceholder('Enter university email address').fill(STUDENT_EMAIL);
    await page.getByPlaceholder('Enter password').fill('StudentPass123!');

    const [studentRegResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/auth/student/register') && r.request().method() === 'POST'),
      page.getByTestId('student-auth-submit-btn').click(),
    ]);
    assert.equal(studentRegResp.status(), 201, 'Student UI registration must return 201');
    const studentRegBody = await studentRegResp.json();
    assert.equal(studentRegBody.user.role, 'student');
    assert.ok(studentRegBody.token, 'Student gets session token immediately without OTP');

    await page.getByText('Student Pass').waitFor({ state: 'visible', timeout: 10000 });
    const studentToken = await page.evaluate(() => localStorage.getItem('rove_auth_token'));
    assert.ok(studentToken, 'Student token stored in localStorage');

    // Verify DB state
    const stuDb = await pool.query(`SELECT id, role FROM users WHERE email = $1`, [STUDENT_EMAIL]);
    assert.equal(stuDb.rows[0].role, 'student');
    const stuProfileDb = await pool.query(`SELECT id FROM student_profiles WHERE user_id = $1`, [stuDb.rows[0].id]);
    assert.equal(stuProfileDb.rows.length, 1);

    const stuDashRes = await fetch(`${BASE_URL}/api/student/dashboard`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(stuDashRes.status, 200, 'Student dashboard accessible to student');
    results.push('Case 1: Student Registration UI (no OTP) + DB role=student + Student Dashboard 200 PASS');

    // Sign out via localStorage clear for clean next UI test
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });

    // ---------------------------------------------------------------
    // CASE 2: Student attempts Driver Registration
    // ---------------------------------------------------------------
    // 2a: Non-approved email via Driver UI
    await page.getByRole('button', { name: /Continue as Driver/i }).click();
    await page.getByRole('button', { name: 'Sign Up' }).click();
    await page.getByPlaceholder('Enter driver full name').fill('Blocked Student Driver');
    await page.getByTestId('registration-phone-input').fill('+92 301 2223344');
    await page.getByPlaceholder('Enter license number').fill('LHR-9988');
    await page.getByPlaceholder('Enter driver email address').fill(UNAPPROVED_DRIVER_EMAIL);
    await page.getByPlaceholder('Enter password').fill('DriverPass123!');

    const [unapprovedResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/auth/driver/register')),
      page.getByTestId('driver-auth-submit-btn').click(),
    ]);
    assert.equal(unapprovedResp.status(), 403, 'Non-approved email driver registration must return 403');
    await page.getByTestId('auth-form-error').waitFor({ state: 'visible' });

    // 2b: Existing Student email via Driver UI
    await page.getByPlaceholder('Enter driver email address').fill(STUDENT_EMAIL);
    const [existingStuDrvResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/auth/driver/register')),
      page.getByTestId('driver-auth-submit-btn').click(),
    ]);
    assert.equal(existingStuDrvResp.status(), 403, 'Existing student email cannot register as driver');

    // 2c: Admin whitelist refuses existing Student email (409)
    const whitelistStudentRes = await fetch(`${BASE_URL}/api/admin/approve-driver-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ email: STUDENT_EMAIL }),
    });
    assert.equal(whitelistStudentRes.status, 409, 'Admin approve-driver-email must reject existing student email');

    // 2d: Authenticated Student session attempting Driver registration with an approved email -> 403
    const preApproveRes = await fetch(`${BASE_URL}/api/admin/approve-driver-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ email: DRIVER_EMAIL, fullName: 'Approved Candidate' }),
    });
    assert.equal(preApproveRes.status, 200);

    const activeSessionDriverAttempt = await fetch(`${BASE_URL}/api/auth/driver/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({
        fullName: 'Student Switching',
        email: DRIVER_EMAIL,
        password: 'Password123!',
        phone: '+92 302 3334455',
        licenseNumber: 'LHR-1122',
      }),
    });
    assert.equal(activeSessionDriverAttempt.status, 403, 'Active student session blocked from driver registration');
    results.push('Case 2: Student blocked from Driver Registration (unapproved 403, existing student 403, whitelist 409, active session 403) PASS');

    // ---------------------------------------------------------------
    // CASE 3: Driver Registers via Driver Registration with Approved Email -> Pending Approval (No Token)
    // ---------------------------------------------------------------
    await page.getByPlaceholder('Enter driver full name').fill('Test Security Driver');
    await page.getByTestId('registration-phone-input').fill('+92 302 4445566');
    await page.getByPlaceholder('Enter license number').fill('LHR-776655');
    await page.getByPlaceholder('Enter driver email address').fill(DRIVER_EMAIL);
    await page.getByPlaceholder('Enter password').fill('DriverPass123!');

    const [drvRegResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/auth/driver/register')),
      page.getByTestId('driver-auth-submit-btn').click(),
    ]);
    assert.equal(drvRegResp.status(), 201, 'Approved email driver registration must succeed 201');
    const drvRegBody = await drvRegResp.json();
    assert.equal(drvRegBody.requiresAdminApproval, true);
    assert.equal(drvRegBody.driverStatus, 'pending_approval');
    assert.equal(drvRegBody.token, undefined, 'Pending driver must NOT receive auth token');

    await page.getByTestId('auth-form-success').waitFor({ state: 'visible' });
    const pendingSuccessText = await page.getByTestId('auth-form-success').innerText();
    assert.match(pendingSuccessText, /pending administrator approval/i);

    const drvDb = await pool.query(`SELECT id, uid, role FROM users WHERE email = $1`, [DRIVER_EMAIL]);
    assert.equal(drvDb.rows[0].role, 'driver');
    const drvProfileDb = await pool.query(
      `SELECT id, status, is_available FROM driver_profiles WHERE user_id = $1`,
      [drvDb.rows[0].id]
    );
    assert.equal(drvProfileDb.rows[0].status, 'pending_approval');
    assert.equal(drvProfileDb.rows[0].is_available, false);
    const createdDriverId = drvProfileDb.rows[0].id;
    results.push('Case 3: Approved-email Driver Registration creates pending_approval driver without token PASS');

    // ---------------------------------------------------------------
    // CASE 4: Unapproved Driver Access Denied
    // ---------------------------------------------------------------
    // UI login while still on Sign In tab
    await page.getByPlaceholder('Enter driver email address').fill(DRIVER_EMAIL);
    await page.getByPlaceholder('Enter password').fill('DriverPass123!');
    const [pendingLoginResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/auth/driver/login')),
      page.getByTestId('driver-auth-submit-btn').click(),
    ]);
    assert.equal(pendingLoginResp.status(), 403, 'Pending driver login must be denied 403');
    await page.getByTestId('auth-form-error').waitFor({ state: 'visible' });

    // Even if a token existed for this pending driver, requireDriver must block all driver endpoints
    const forgedPendingDriverToken = makeSignedToken(
      { id: drvDb.rows[0].id, uid: drvDb.rows[0].uid, email: DRIVER_EMAIL, role: 'driver' },
      EPHEMERAL_SECRET
    );
    const pendingDashRes = await fetch(`${BASE_URL}/api/driver/dashboard`, {
      headers: { Authorization: `Bearer ${forgedPendingDriverToken}` },
    });
    assert.equal(pendingDashRes.status, 403, 'Pending driver blocked from /api/driver/dashboard');

    const pendingAcceptRes = await fetch(`${BASE_URL}/api/driver/accept-ride`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${forgedPendingDriverToken}`,
      },
      body: JSON.stringify({ studentScheduleId: 999999 }),
    });
    assert.equal(pendingAcceptRes.status, 403, 'Pending driver blocked from /api/driver/accept-ride');
    results.push('Case 4: Unapproved Driver denied login (403) and all Driver Portal APIs (403) PASS');

    // ---------------------------------------------------------------
    // CASE 5: Approved Driver Access Allowed
    // ---------------------------------------------------------------
    const approveStatusRes = await fetch(`${BASE_URL}/api/admin/update-driver-status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ driverId: createdDriverId, status: 'approved' }),
    });
    assert.equal(approveStatusRes.status, 200, 'Admin approves driver account');

    await page.getByPlaceholder('Enter driver email address').fill(DRIVER_EMAIL);
    await page.getByPlaceholder('Enter password').fill('DriverPass123!');
    const [approvedLoginResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/auth/driver/login')),
      page.getByTestId('driver-auth-submit-btn').click(),
    ]);
    assert.equal(approvedLoginResp.status(), 200, 'Approved driver login succeeds 200');
    await page.getByText('Driver Terminal').waitFor({ state: 'visible', timeout: 10000 });
    const driverToken = await page.evaluate(() => localStorage.getItem('rove_auth_token'));
    assert.ok(driverToken, 'Approved driver receives auth token');

    const drvDashRes = await fetch(`${BASE_URL}/api/driver/dashboard`, {
      headers: { Authorization: `Bearer ${driverToken}` },
    });
    assert.equal(drvDashRes.status, 200, 'Approved driver can access /api/driver/dashboard');
    results.push('Case 5: Approved Driver login via UI + Driver Terminal + /api/driver/dashboard 200 PASS');

    // ---------------------------------------------------------------
    // CASE 6: Student Attempts Driver Portal APIs -> 403
    // ---------------------------------------------------------------
    const sDrvDash = await fetch(`${BASE_URL}/api/driver/dashboard`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(sDrvDash.status, 403);

    const sAcceptRide = await fetch(`${BASE_URL}/api/driver/accept-ride`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ studentScheduleId: 1 }),
    });
    assert.equal(sAcceptRide.status, 403);

    const sToggleAvail = await fetch(`${BASE_URL}/api/driver/toggle-availability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ isAvailable: true }),
    });
    assert.equal(sToggleAvail.status, 403);

    const sVehicle = await fetch(`${BASE_URL}/api/driver/vehicle`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ registrationNumber: 'ABC-123' }),
    });
    assert.equal(sVehicle.status, 403);
    results.push('Case 6: Student blocked from all Driver Portal APIs (403) PASS');

    // ---------------------------------------------------------------
    // CASE 7: Driver Attempts Student Portal APIs -> 403
    // ---------------------------------------------------------------
    const dStuDash = await fetch(`${BASE_URL}/api/student/dashboard`, {
      headers: { Authorization: `Bearer ${driverToken}` },
    });
    assert.equal(dStuDash.status, 403);

    const dReqRide = await fetch(`${BASE_URL}/api/student/request-ride`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${driverToken}` },
      body: JSON.stringify({ pickupTiming: '08:00 AM', dropoffTiming: '04:00 PM' }),
    });
    assert.equal(dReqRide.status, 403);

    const dStuProf = await fetch(`${BASE_URL}/api/student/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${driverToken}` },
      body: JSON.stringify({ fullName: 'Driver Trying Student' }),
    });
    assert.equal(dStuProf.status, 403);
    results.push('Case 7: Driver blocked from all Student Portal APIs (403) PASS');

    // ---------------------------------------------------------------
    // CASE 8: Role Tampering, Privilege Escalation & Revocation Rejected
    // ---------------------------------------------------------------
    const tamperStuReg = await fetch(`${BASE_URL}/api/auth/student/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Tamper Student',
        email: TAMPER_STUDENT_EMAIL,
        password: 'Password123!',
        phone: '+92 303 1112233',
        studentIdNumber: 'FA24-9999',
        role: 'driver',
        isAdmin: true,
      }),
    });
    assert.equal(tamperStuReg.status, 403, 'Role tampering on student register rejected 403');

    const tamperDrvReg = await fetch(`${BASE_URL}/api/auth/driver/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Tamper Driver',
        email: TAMPER_DRIVER_EMAIL,
        password: 'Password123!',
        phone: '+92 304 1112233',
        licenseNumber: 'LHR-0001',
        role: 'student',
        status: 'approved',
        isApproved: true,
      }),
    });
    assert.equal(tamperDrvReg.status, 403, 'Role/status tampering on driver register rejected 403');

    const tamperProfRes = await fetch(`${BASE_URL}/api/student/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ role: 'driver' }),
    });
    assert.equal(tamperProfRes.status, 403, 'Role change in student profile update rejected 403');

    // Tampered token signature (changing student payload role to driver)
    const [origPayloadB64, origSig] = studentToken.split('.');
    const parsedPayload = JSON.parse(Buffer.from(origPayloadB64, 'base64url').toString('utf8'));
    const forgedB64 = Buffer.from(JSON.stringify({ ...parsedPayload, role: 'driver' })).toString('base64url');
    const tamperedJwt = `${forgedB64}.${origSig}`;
    const tamperedJwtRes = await fetch(`${BASE_URL}/api/driver/dashboard`, {
      headers: { Authorization: `Bearer ${tamperedJwt}` },
    });
    assert.equal(tamperedJwtRes.status, 401, 'Tampered JWT signature rejected 401');

    // Student & Driver blocked from admin endpoints
    const stuAdminRes = await fetch(`${BASE_URL}/api/admin/driver-approvals`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(stuAdminRes.status, 403);
    const drvAdminRes = await fetch(`${BASE_URL}/api/admin/driver-approvals`, {
      headers: { Authorization: `Bearer ${driverToken}` },
    });
    assert.equal(drvAdminRes.status, 403);

    // Revoking driver email immediately locks driver out
    const revokeRes = await fetch(`${BASE_URL}/api/admin/revoke-driver-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ email: DRIVER_EMAIL }),
    });
    assert.equal(revokeRes.status, 200);
    const revokedDashRes = await fetch(`${BASE_URL}/api/driver/dashboard`, {
      headers: { Authorization: `Bearer ${driverToken}` },
    });
    assert.equal(revokedDashRes.status, 403, 'Revoked driver immediately blocked from /api/driver/dashboard');

    // Verify neither tampered email created any DB user
    const tamperCheck = await pool.query(
      `SELECT id FROM users WHERE email = ANY($1)`,
      [[TAMPER_STUDENT_EMAIL, TAMPER_DRIVER_EMAIL]]
    );
    assert.equal(tamperCheck.rows.length, 0, 'Tampered registrations must create zero users');
    results.push('Case 8: Role/status tampering (403), forged JWT (401), admin isolation (403), revocation (403) PASS');

    assert.equal(consoleErrors.length, 0, `Unexpected browser console/page errors: ${consoleErrors.join('; ')}`);

    console.log('\n=== VERIFICATION SUMMARY ===');
    for (const r of results) console.log('PASS:', r);
    console.log('Zero unexpected console/page errors.');
  } catch (err) {
    console.error('\nTEST FAILED:', err);
    if (serverLogs) console.error('\n--- Server Logs Tail ---\n', serverLogs.slice(-2000));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    serverProc.kill('SIGTERM');
    await cleanupTestData(pool).catch((e) => console.error('Cleanup error:', e));
    await pool.end();
  }
}

main();
