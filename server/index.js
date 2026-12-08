// /server/index.js
const express = require('express');
const cors = require('cors');
const { Resend } = require('resend');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
require('dotenv').config();

const app = express();
// Security headers configured for current site capabilities.
// Permissions-Policy is intentionally restrictive.
// If new browser features or third-party integrations are introduced,
// this section MUST be reviewed and updated.
app.use(
  helmet({
    permissionsPolicy: {
      features: {
        camera: [],
        microphone: [],
        geolocation: [],
        payment: [],
        usb: [],
        bluetooth: [],
        accelerometer: [],
        gyroscope: [],
        magnetometer: [],
        fullscreen: [],
        autoplay: []
      }
    }
  })
);
const PORT = process.env.PORT || 3000;

// Initialize Resend
const resend = new Resend(process.env.RESEND_API_KEY);

// Basic email format validation
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// HTML escaping function to prevent injection in emails
function escapeHtml(text) {
  if (!text) return "";
  return text.replace(/[&<>"']/g, (char) => {
    const map = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return map[char];
  });
}

// Cloudflare Turnstile verification. Fail closed if the secret is unavailable,
// and bind successful tokens to the expected Farmhouse hostname and form action.
const TURNSTILE_ALLOWED_HOSTNAMES = new Set([
  'farmhouseartisancheese.com',
  'www.farmhouseartisancheese.com'
]);

async function verifyTurnstileToken(token, remoteIp, expectedAction) {
  const secret = process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
  if (!secret) {
    console.error('CLOUDFLARE_TURNSTILE_SECRET_KEY is not configured');
    return false;
  }

  if (!token || !expectedAction) return false;

  const body = new URLSearchParams({
    secret,
    response: token
  });
  if (remoteIp) body.append('remoteip', remoteIp);

  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body
    });

    if (!response.ok) return false;

    const result = await response.json();
    return result.success === true &&
      TURNSTILE_ALLOWED_HOSTNAMES.has(result.hostname) &&
      result.action === expectedAction;
  } catch (error) {
    console.error('Turnstile verification error:', error.message);
    return false;
  }
}

function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress;
}

// Newsletter consent (CASL). The wording below must match what visitors see next to
// the opt-in checkbox / above the Subscribe button. If the on-page wording changes,
// update it here too: it is what gets recorded as the consent they gave.
const NEWSLETTER_CONSENT_TEXT = {
  checkbox: 'Please email me the monthly Farmhouse Gazette: recipes, seasonal selections and your "Cheese of the Month".',
  checkboxNote: '(By checking this box, you provide express consent to receive electronic news and marketing promotions from Farmhouse Artisan Cheese. You can withdraw your consent and unsubscribe at any time by clicking the link at the bottom of our emails or by contacting us at info@farmhouseartisancheese.com.)',
  subscribe: 'By subscribing, you agree to receive our newsletter from Farmhouse Artisan Cheese. You can unsubscribe at any time.'
};

// Subscribe an address to the Campaign Monitor list. Throws if Campaign Monitor refuses.
async function subscribeToNewsletter(name, email) {
  const cmResponse = await fetch(
    `https://api.createsend.com/api/v3.3/subscribers/${process.env.CAMPAIGN_MONITOR_LIST_ID}.json`,
    {
      method: 'POST',
      headers: {
        'Authorization':
          'Basic ' + Buffer.from(process.env.CAMPAIGN_MONITOR_API_KEY + ':x').toString('base64'),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        EmailAddress: email,
        Name: name,
        Resubscribe: true,
        ConsentToTrack: 'Yes'
      })
    }
  );

  if (!cmResponse.ok) {
    const errorText = await cmResponse.text();
    throw new Error(`Campaign Monitor error: ${errorText}`);
  }
}

// The welcome email every new subscriber gets, whichever form they signed up through.
async function sendWelcomeEmail(name, email) {
  const safeName = escapeHtml(name);
  await resend.emails.send({
    from: 'farmhouse-auto-reply@radarmagnet.com',
    to: email,
    subject: 'Welcome to Farmhouse Artisan Cheese',
    html: `
      <h2>Welcome, ${safeName}!</h2>
      <p>Thank you for joining our email list. We're delighted to have you as part of our community.</p>
      <p>We look forward to sharing recipes, seasonal selections and our "Cheese of the Month" with you.</p>
      <p>Browse our selection online and stay connected with us on <a href="https://www.facebook.com/farmhouseartisancheese/">Facebook</a> and <a href="https://www.instagram.com/farmhouseartisancheese/">Instagram</a> for inspiration, seasonal offerings, and behind-the-scenes glimpses of our shop.</p>
      <p>Curious what you missed? Catch up on past issues anytime in our <a href="https://farmhouseartisancheese.com/archives.html">newsletter archive</a>.</p>
      <p>And when you are in the neighbourhood, drop in and visit us at our Oakville location on Kerr Street just north of Lakeshore.</p>
      <br>
      <p>Best regards,</p>
      <p><strong>Farmhouse Artisan Cheese</strong></p>
      <p>345 Kerr Street, Oakville, ON L6K 3B7</p>
      <p>(905) 582-9600</p>
    `
  });
}

// Handle the optional newsletter checkbox on the contact and gift box forms.
// Only an explicit boolean true counts as consent. A Campaign Monitor failure must not
// fail the visitor's message or order, so it is reported to the owner instead.
// Returns { optedIn, synced, record } where record is an HTML snippet for the owner email.
async function handleNewsletterOptIn({ optIn, name, email, form, sourcePage }) {
  if (optIn !== true) {
    return { optedIn: false, synced: false, record: '<p><strong>Newsletter opt-in:</strong> No</p>' };
  }

  const consentedAt = new Date().toISOString();
  const page = typeof sourcePage === 'string' ? escapeHtml(sourcePage.slice(0, 200)) : 'unknown';
  let synced = true;
  try {
    await subscribeToNewsletter(name, email);
  } catch (error) {
    synced = false;
    console.error('Newsletter opt-in could not be added to Campaign Monitor:', error.message);
  }

  console.log(`Newsletter consent recorded: form=${form} page=${page} at=${consentedAt} synced=${synced}`);

  const record = `
        <p><strong>Newsletter opt-in:</strong> Yes (${synced ? 'added to the Campaign Monitor list' : '<strong>could not be added automatically, please add this address to the list by hand</strong>'})</p>
        <p style="color:#666; font-size: 0.9em;">Consent record: ${escapeHtml(consentedAt)} | form: ${escapeHtml(form)} | page: ${page}<br>
        Wording shown: "${escapeHtml(NEWSLETTER_CONSENT_TEXT.checkbox)} ${escapeHtml(NEWSLETTER_CONSENT_TEXT.checkboxNote)}"</p>`;

  return { optedIn: true, synced, record };
}

// Middleware
app.use(cors({
  origin: process.env.NODE_ENV === 'production'
    ? 'https://farmhouseartisancheese.com'
    : ['https://farmhouseartisancheese.com', 'http://127.0.0.1:5500', 'http://localhost:5500']
}));
app.use(express.json());

// Rate limiting for contact form - 5 submissions per hour per IP
const contactLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5,
  message: 'Too many contact form submissions from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiting for newsletter signup - 5 signups per hour per IP
const newsletterLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // limit each IP to 5 requests per windowMs
  message: 'Too many newsletter signup attempts from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiting for gift box orders - 5 submissions per hour per IP
const giftBoxLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: 'Too many gift box order submissions from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiting for charcuterie board order requests - 5 submissions per hour per IP
const boardOrderLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: 'Too many board order requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Health check endpoint
app.get('/', (req, res) => {
  res.json({ status: 'Farmhouse Artisan Cheese API is running' });
});

// Contact form endpoint with rate limiting
app.post('/api/contact', contactLimiter, async (req, res) => {
  try {
    const { name, email, phone, message, newsletterOptIn, sourcePage, website, turnstileToken, turnstileAction } = req.body;

    const turnstileOk = turnstileAction === 'contact' &&
      await verifyTurnstileToken(turnstileToken, getClientIp(req), 'contact');
    if (!turnstileOk) {
      return res.status(403).json({ error: 'Human verification failed. Please try again.' });
    }

    // Honeypot check: bots fill hidden fields, humans never see them
    if (website) {
      return res.json({ success: true, message: 'Email sent successfully' });
    }

    // Validate required fields
    if (!name || !email || !message) {
      return res.status(400).json({ error: 'Name, email, and message are required' });
    }

    // Email format validation
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address' });
    }

    // Input length limits
    if (name.length > 100 || email.length > 254 || (phone && phone.length > 20) || message.length > 2000) {
      return res.status(400).json({ error: 'One or more fields exceed the maximum allowed length' });
    }

    // Sanitize user input
    const safeName = escapeHtml(name);
    const safeEmail = escapeHtml(email);
    const safePhone = escapeHtml(phone);
    const safeMessage = escapeHtml(message);

    const optIn = await handleNewsletterOptIn({
      optIn: newsletterOptIn, name, email, form: 'contact', sourcePage
    });

    await resend.emails.send({
      from: 'farmhouse-auto-reply@radarmagnet.com',
      to: [process.env.OWNER_EMAIL, process.env.BACKUP_EMAIL],
      subject: `New Contact Form Submission from ${safeName}`,
      html: `
        <h2>New Contact Form Submission</h2>
        <p><strong>Name:</strong> ${safeName}</p>
        <p><strong>Email:</strong> ${safeEmail}</p>
        <p><strong>Phone:</strong> ${safePhone || 'Not provided'}</p>
        <p><strong>Message:</strong></p>
        <p>${safeMessage}</p>
        ${optIn.record}
      `
    });

    await resend.emails.send({
      from: 'farmhouse-auto-reply@radarmagnet.com',
      to: email,
      subject: 'Thank you for contacting Farmhouse Artisan Cheese',
      html: `
        <h2>Thank you for reaching out!</h2>
        <p>Dear ${safeName},</p>
        <p>We've received your message and will get back to you shortly.</p>
        ${optIn.optedIn ? '<p>Thank you for opting in to our newsletter, The Farmhouse Gazette. You can unsubscribe at any time using the link in any issue.</p>' : ''}
        <p>Browse our selection online and stay connected with us on <a href="https://www.facebook.com/farmhouseartisancheese/">Facebook</a> and <a href="https://www.instagram.com/farmhouseartisancheese/">Instagram</a> for inspiration, seasonal offerings, and behind-the-scenes glimpses of our shop.</p>
        <p>And when you are in the neighbourhood, drop in and visit us at our Oakville location on Kerr Street just north of Lakeshore.</p>
        <br>
        <p>Best regards,</p>
        <p><strong>Farmhouse Artisan Cheese</strong></p>
        <p>345 Kerr Street, Oakville, ON L6K 3B7</p>
        <p>(905) 582-9600</p>
      `
    });

    // Separate welcome email, only once they are actually on the list. The message or
    // order is already delivered, so a failure here is logged and must not fail the request.
    if (optIn.synced) {
      try {
        await sendWelcomeEmail(name, email);
      } catch (error) {
        console.error('Newsletter welcome email failed:', error.message);
      }
    }

    res.json({ success: true, message: 'Email sent successfully' });
  } catch (error) {
    console.error('Error sending email:', error);
    res.status(500).json({ error: 'Failed to send email' });
  }
});

// Newsletter signup endpoint with rate limiting
app.post('/api/newsletter', newsletterLimiter, async (req, res) => {
  try {
    const { name, email, phone, sourcePage, website, turnstileToken, turnstileAction } = req.body;

    const turnstileOk = turnstileAction === 'newsletter' &&
      await verifyTurnstileToken(turnstileToken, getClientIp(req), 'newsletter');
    if (!turnstileOk) {
      return res.status(403).json({ error: 'Human verification failed. Please try again.' });
    }

    // Honeypot check: bots fill hidden fields, humans never see them
    if (website) {
      return res.json({ success: true, message: 'Newsletter signup successful' });
    }

    // Validate required fields
    if (!name || !email) {
      return res.status(400).json({ error: 'Name and email are required' });
    }

    // Email format validation
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address' });
    }

    // Input length limits
    if (name.length > 100 || email.length > 254 || (phone && phone.length > 20)) {
      return res.status(400).json({ error: 'One or more fields exceed the maximum allowed length' });
    }

    // Sanitize user input
    const safeName = escapeHtml(name);
    const safeEmail = escapeHtml(email);
    const safePhone = escapeHtml(phone);

    await subscribeToNewsletter(name, email);

    const consentedAt = new Date().toISOString();
    const safePage = typeof sourcePage === 'string' ? escapeHtml(sourcePage.slice(0, 200)) : 'unknown';
    console.log(`Newsletter consent recorded: form=newsletter page=${safePage} at=${consentedAt} synced=true`);

    await resend.emails.send({
      from: 'farmhouse-auto-reply@radarmagnet.com',
      to: [process.env.OWNER_EMAIL, process.env.BACKUP_EMAIL],
      subject: `New Newsletter Signup from ${safeName}`,
      html: `
        <h2>New Newsletter Signup</h2>
        <p><strong>Name:</strong> ${safeName}</p>
        <p><strong>Email:</strong> ${safeEmail}</p>
        <p><strong>Phone:</strong> ${safePhone || 'Not provided'}</p>
        <p style="color:#666; font-size: 0.9em;">Consent record: ${escapeHtml(consentedAt)} | form: newsletter | page: ${safePage}<br>
        Wording shown: "${escapeHtml(NEWSLETTER_CONSENT_TEXT.subscribe)}"</p>
      `
    });

    await sendWelcomeEmail(name, email);

    res.json({ success: true, message: 'Newsletter signup successful' });
  } catch (error) {
    console.error('Error processing newsletter signup:', error);
    res.status(500).json({ error: 'Failed to process signup' });
  }
});

// Gift box order endpoint with rate limiting
app.post('/api/gift-box-order', giftBoxLimiter, async (req, res) => {
  try {
    const { name, email, phone, boxes, newsletterOptIn, sourcePage, website, turnstileToken, turnstileAction } = req.body;

    const turnstileOk = turnstileAction === 'gift_box_order' &&
      await verifyTurnstileToken(turnstileToken, getClientIp(req), 'gift_box_order');
    if (!turnstileOk) {
      return res.status(403).json({ error: 'Human verification failed. Please try again.' });
    }

    // Honeypot check: bots fill hidden fields, humans never see them
    if (website) {
      return res.json({ success: true, message: 'Order received' });
    }

    // Validate required fields
    if (!name || !email || !phone) {
      return res.status(400).json({ error: 'Name, email, and phone are required' });
    }

    // Email format validation
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address' });
    }

    // Input length limits
    if (name.length > 100 || email.length > 254 || phone.length > 20) {
      return res.status(400).json({ error: 'One or more fields exceed the maximum allowed length' });
    }

    // Validate box selection
    if (!Array.isArray(boxes) || boxes.length === 0) {
      return res.status(400).json({ error: 'Please select at least one gift box' });
    }

    // 'The Executive' kept as an alias so orders from a cached older page still work.
    const customBoxNames = ['Custom Gift Box', 'The Executive'];
    const allowedBoxes = ['The Discovery', 'The Master', ...customBoxNames];
    for (const box of boxes) {
      if (!box.name || !allowedBoxes.includes(box.name)) {
        return res.status(400).json({ error: 'Invalid gift box selection' });
      }
      if (!customBoxNames.includes(box.name)) {
        const qty = parseInt(box.qty, 10);
        if (isNaN(qty) || qty < 1 || qty > 99) {
          return res.status(400).json({ error: `Invalid quantity for ${box.name}` });
        }
      }
    }

    // Sanitize user input
    const safeName = escapeHtml(name);
    const safeEmail = escapeHtml(email);
    const safePhone = escapeHtml(phone);

    const optIn = await handleNewsletterOptIn({
      optIn: newsletterOptIn, name, email, form: 'gift_box_order', sourcePage
    });

    // Build order summary table for store notification email
    const orderRows = boxes.map(box => {
      if (customBoxNames.includes(box.name)) {
        return `<tr>
          <td style="padding: 10px 16px 10px 0;"><strong>${escapeHtml(box.name)}</strong></td>
          <td style="padding: 10px 16px 10px 0;">Custom Pricing</td>
          <td style="padding: 10px 0; color: #666;">Team to discuss directly</td>
        </tr>`;
      }
      const price = box.name === 'The Discovery' ? '$85 + tax' : '$169 + tax';
      return `<tr>
        <td style="padding: 10px 16px 10px 0;"><strong>${escapeHtml(box.name)}</strong></td>
        <td style="padding: 10px 16px 10px 0;">${price}</td>
        <td style="padding: 10px 0;">Qty: ${parseInt(box.qty, 10)}</td>
      </tr>`;
    }).join('');

    await resend.emails.send({
      from: 'farmhouse-auto-reply@radarmagnet.com',
      to: [process.env.OWNER_EMAIL, process.env.BACKUP_EMAIL],
      subject: `New Gift Box Order from ${safeName}`,
      html: `
        <h2>New Gift Box Order</h2>
        <p><strong>Name:</strong> ${safeName}</p>
        <p><strong>Email:</strong> ${safeEmail}</p>
        <p><strong>Phone:</strong> ${safePhone}</p>
        <h3>Order Summary</h3>
        <table style="border-collapse: collapse; width: 100%; max-width: 500px;">
          <thead>
            <tr style="border-bottom: 1px solid #e5e5e5;">
              <th style="text-align: left; padding: 8px 16px 8px 0; font-weight: 600;">Box</th>
              <th style="text-align: left; padding: 8px 16px 8px 0; font-weight: 600;">Price</th>
              <th style="text-align: left; padding: 8px 0; font-weight: 600;">Details</th>
            </tr>
          </thead>
          <tbody>${orderRows}</tbody>
        </table>
        ${optIn.record}
      `
    });

    await resend.emails.send({
      from: 'farmhouse-auto-reply@radarmagnet.com',
      to: email,
      subject: 'Your Gift Box Order — Farmhouse Artisan Cheese',
      html: `
        <h2>Thank you, ${safeName}!</h2>
        <p>We've received your gift box order and a member of our team will be in touch within 24–48 hours to confirm the details.</p>
        ${optIn.optedIn ? '<p>Thank you for opting in to our newsletter, The Farmhouse Gazette. You can unsubscribe at any time using the link in any issue.</p>' : ''}
        <p>If you have any questions in the meantime, you're always welcome to reach us by phone at (905) 582-9600, or stop by our shop on Kerr Street in Oakville.</p>
        <p>We look forward to curating something wonderful for you.</p>
        <br>
        <p>Warmly,</p>
        <p><strong>Farmhouse Artisan Cheese</strong></p>
        <p>345 Kerr Street, Oakville, ON L6K 3B7</p>
        <p>(905) 582-9600</p>
      `
    });

    // Separate welcome email, only once they are actually on the list. The message or
    // order is already delivered, so a failure here is logged and must not fail the request.
    if (optIn.synced) {
      try {
        await sendWelcomeEmail(name, email);
      } catch (error) {
        console.error('Newsletter welcome email failed:', error.message);
      }
    }

    res.json({ success: true, message: 'Order received' });
  } catch (error) {
    console.error('Error processing gift box order:', error);
    res.status(500).json({ error: 'Failed to process order' });
  }
});

// ---- Charcuterie board order requests (boards.html) ----
// Boards are custom, so this is a request the shop confirms by contacting the customer.
// Pickup rules must match HOURS / LEAD_BUSINESS_DAYS in the boards.html script.
const BOARD_PICKUP_HOURS = { 2: [11, 17], 3: [11, 17], 4: [11, 17], 5: [10, 18], 6: [10, 18] }; // Tue-Sat
const BOARD_LEAD_BUSINESS_DAYS = 2;
const BOARD_MAX_DAYS_AHEAD = 180;
const BOARD_STYLES = { farmhouse: 'A Farmhouse board', byob: 'Bring your own board (customer drops off their board)' };
const BOARD_CHEESE_CHOICES = { specialist: 'Ask our specialist (seasonal selection)', favourites: 'Pick your favourites (see details)' };
const BOARD_INCLUDE = {
  'meats': 'Cured meats', 'fresh-fruit': 'Fresh fruit', 'dried-fruit-nuts': 'Dried fruit & nuts',
  'crackers-bread': 'Crackers & bread', 'preserves-honey': 'Preserves & honey',
  'olives-pickles': 'Olives & pickles', 'sweets': 'Chocolate & sweets'
};
const BOARD_DIETARY = { 'vegetarian': 'Vegetarian (no meat)', 'gluten-free': 'Gluten-free', 'nut-free': 'Nut-free', 'other': 'Other (see details)' };
const BOARD_OCCASIONS = ['Holiday gathering', 'Dinner party', 'Corporate event or client meeting', 'Gift',
  'Birthday or celebration', 'Family gathering', 'Quiet night in', 'Other'];

function torontoTodayUTC() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date());
  const get = (t) => Number(parts.find(p => p.type === t).value);
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day')));
}

function boardEarliestPickup() {
  let d = torontoTodayUTC();
  let counted = 0;
  while (counted < BOARD_LEAD_BUSINESS_DAYS) {
    d = new Date(d.getTime() + 86400000);
    if (BOARD_PICKUP_HOURS[d.getUTCDay()]) counted++;
  }
  return d;
}

// Returns an error message, or null if the pickup date and time are acceptable.
function validateBoardPickup(dateStr, timeStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return 'Please choose a pickup date';
  if (typeof timeStr !== 'string' || !/^\d{2}:(00|30)$/.test(timeStr)) return 'Please choose a pickup time';
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (isNaN(date) || date.getUTCDate() !== d) return 'Please choose a valid pickup date';
  if (date < boardEarliestPickup()) return 'Please allow a minimum of 2 business days for board orders';
  if (date > new Date(torontoTodayUTC().getTime() + BOARD_MAX_DAYS_AHEAD * 86400000)) return 'Please choose a pickup date within the next 6 months';
  const hours = BOARD_PICKUP_HOURS[date.getUTCDay()];
  if (!hours) return 'We are closed Sundays and Mondays. Please choose Tuesday to Saturday';
  const [hh, mm] = timeStr.split(':').map(Number);
  const mins = hh * 60 + mm;
  if (mins < hours[0] * 60 || mins > hours[1] * 60 - 30) return 'Please choose a pickup time during our opening hours';
  return null;
}

function formatBoardPickup(dateStr, timeStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const day = date.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const [hh, mm] = timeStr.split(':').map(Number);
  const h12 = ((hh + 11) % 12) + 1;
  return `${day} at ${h12}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'pm' : 'am'}`;
}

app.post('/api/board-order', boardOrderLimiter, async (req, res) => {
  try {
    const { name, email, phone, boardStyle, guests, occasion, cheeseChoice, include, dietary, details,
      pickupDate, pickupTime, newsletterOptIn, sourcePage, website, turnstileToken, turnstileAction } = req.body;

    const turnstileOk = turnstileAction === 'board_order' &&
      await verifyTurnstileToken(turnstileToken, getClientIp(req), 'board_order');
    if (!turnstileOk) {
      return res.status(403).json({ error: 'Human verification failed. Please try again.' });
    }

    // Honeypot check: bots fill hidden fields, humans never see them
    if (website) {
      return res.json({ success: true, message: 'Board request received' });
    }

    if (!name || !email || !phone || !details) {
      return res.status(400).json({ error: 'Name, email, phone and board details are required' });
    }
    if (typeof name !== 'string' || typeof email !== 'string' || typeof phone !== 'string' || typeof details !== 'string') {
      return res.status(400).json({ error: 'Invalid form data' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address' });
    }
    if (name.length > 100 || email.length > 254 || phone.length > 20 || details.length > 2000) {
      return res.status(400).json({ error: 'One or more fields exceed the maximum allowed length' });
    }
    if (details.trim().length < 10) {
      return res.status(400).json({ error: 'Please tell us a little more about the board you would like' });
    }
    if (!Object.prototype.hasOwnProperty.call(BOARD_STYLES, boardStyle)) {
      return res.status(400).json({ error: 'Please choose a board option' });
    }
    if (!Object.prototype.hasOwnProperty.call(BOARD_CHEESE_CHOICES, cheeseChoice)) {
      return res.status(400).json({ error: 'Please choose how you would like your cheeses selected' });
    }
    const guestCount = Number(guests);
    if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 200) {
      return res.status(400).json({ error: 'Please enter the number of guests (1 to 200)' });
    }
    if (occasion && !BOARD_OCCASIONS.includes(occasion)) {
      return res.status(400).json({ error: 'Invalid occasion' });
    }
    const includeList = Array.isArray(include) ? include : [];
    const dietaryList = Array.isArray(dietary) ? dietary : [];
    if (includeList.length > 20 || dietaryList.length > 20 ||
        !includeList.every(v => Object.prototype.hasOwnProperty.call(BOARD_INCLUDE, v)) ||
        !dietaryList.every(v => Object.prototype.hasOwnProperty.call(BOARD_DIETARY, v))) {
      return res.status(400).json({ error: 'Invalid board selection' });
    }
    const pickupError = validateBoardPickup(pickupDate, pickupTime);
    if (pickupError) {
      return res.status(400).json({ error: pickupError });
    }

    const safeName = escapeHtml(name);
    const safeEmail = escapeHtml(email);
    const safePhone = escapeHtml(phone);
    const safeDetails = escapeHtml(details.trim()).replace(/\n/g, '<br>');
    const pickupText = escapeHtml(formatBoardPickup(pickupDate, pickupTime));
    const includeText = includeList.length ? includeList.map(v => escapeHtml(BOARD_INCLUDE[v])).join(', ') : 'Our choice';
    const dietaryText = dietaryList.length ? dietaryList.map(v => escapeHtml(BOARD_DIETARY[v])).join(', ') : 'None given';
    const occasionText = occasion ? escapeHtml(occasion) : 'Not given';

    const row = (label, value) => `<tr>
          <td style="padding: 8px 16px 8px 0; vertical-align: top; white-space: nowrap;"><strong>${label}</strong></td>
          <td style="padding: 8px 0; vertical-align: top;">${value}</td>
        </tr>`;
    const summary = `
        <table style="border-collapse: collapse; width: 100%; max-width: 560px;">
          <tbody>
            ${row('Pickup', pickupText)}
            ${row('Board', escapeHtml(BOARD_STYLES[boardStyle]))}
            ${row('Guests', String(guestCount))}
            ${row('Occasion', occasionText)}
            ${row('Cheeses', escapeHtml(BOARD_CHEESE_CHOICES[cheeseChoice]))}
            ${row('Also on the board', includeText)}
            ${row('Dietary needs', dietaryText)}
          </tbody>
        </table>
        <p><strong>Details:</strong></p>
        <p>${safeDetails}</p>`;

    const optIn = await handleNewsletterOptIn({
      optIn: newsletterOptIn, name, email, form: 'board_order', sourcePage
    });

    await resend.emails.send({
      from: 'farmhouse-auto-reply@radarmagnet.com',
      to: [process.env.OWNER_EMAIL, process.env.BACKUP_EMAIL],
      reply_to: email,
      subject: `New Board Order Request from ${safeName} (pickup ${pickupDate})`,
      html: `
        <h2>New Charcuterie Board Request</h2>
        <p>This is a request. Please contact the customer to confirm the details and price.</p>
        <p><strong>Name:</strong> ${safeName}</p>
        <p><strong>Email:</strong> ${safeEmail}</p>
        <p><strong>Phone:</strong> ${safePhone}</p>
        ${summary}
        ${optIn.record}
      `
    });

    await resend.emails.send({
      from: 'farmhouse-auto-reply@radarmagnet.com',
      to: email,
      subject: 'Your Board Request — Farmhouse Artisan Cheese',
      html: `
        <h2>Thank you, ${safeName}!</h2>
        <p>We've received your charcuterie board request. A member of our team will contact you to confirm the details and price. Your order is final once we've confirmed it with you.</p>
        <h3>Your request</h3>
        ${summary}
        <p>Boards are for pickup at 345 Kerr Street, Oakville.</p>
        ${optIn.optedIn ? '<p>Thank you for opting in to our newsletter, The Farmhouse Gazette. You can unsubscribe at any time using the link in any issue.</p>' : ''}
        <p>If you have any questions in the meantime, you're always welcome to reach us by phone at (905) 582-9600, or stop by our shop on Kerr Street in Oakville.</p>
        <br>
        <p>Warmly,</p>
        <p><strong>Farmhouse Artisan Cheese</strong></p>
        <p>345 Kerr Street, Oakville, ON L6K 3B7</p>
        <p>(905) 582-9600</p>
      `
    });

    // Separate welcome email, only once they are actually on the list. The request is
    // already delivered, so a failure here is logged and must not fail the request.
    if (optIn.synced) {
      try {
        await sendWelcomeEmail(name, email);
      } catch (error) {
        console.error('Newsletter welcome email failed:', error.message);
      }
    }

    res.json({ success: true, message: 'Board request received' });
  } catch (error) {
    console.error('Error processing board order request:', error);
    res.status(500).json({ error: 'Failed to process board request' });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});