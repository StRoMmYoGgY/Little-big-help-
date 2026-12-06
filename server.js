import 'dotenv/config';
import http from 'http';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'url';

const execFileAsync = promisify(execFile);
import { GoogleGenAI } from '@google/genai';
import { initializeApp } from 'firebase/app';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  getDocs
} from 'firebase/firestore';
import { isCloudSqlConfigured } from './src/db/index.ts';
import {
  sqlGetCampaigns,
  sqlUpsertCampaign,
  sqlDeleteCampaign,
  sqlGetInquiries,
  sqlUpsertInquiry,
  sqlDeleteInquiry,
  sqlGetReviews,
  sqlUpsertReview,
  sqlDeleteReview,
  sqlGetRecentWork,
  sqlUpsertRecentWorkItem,
  sqlGetAdminSession,
  sqlUpsertAdminSession,
  sqlDeleteAdminSession,
  sqlGetReputationConfig,
  sqlUpsertReputationConfig
} from './src/db/repositories.ts';
import { getOrCreateUser } from './src/db/users.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { requireAuth } from './src/middleware/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '.env') });

const app = express();

// Parse port and host from CLI arguments or environment variables
const cliArgs = process.argv.slice(2);
let cliPort = null;
let cliHost = null;
for (let i = 0; i < cliArgs.length; i++) {
  if (cliArgs[i] === '--port' && cliArgs[i + 1]) {
    cliPort = parseInt(cliArgs[i + 1], 10);
  }
  if (cliArgs[i] === '--host' && cliArgs[i + 1]) {
    cliHost = cliArgs[i + 1];
  }
}
const PORT = cliPort || (process.env.PORT ? parseInt(process.env.PORT, 10) : 3000);
const HOST = cliHost || process.env.HOST || '0.0.0.0';
const DATA_DIR = path.join(__dirname, 'data');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const CAMPAIGNS_FILE = path.join(DATA_DIR, 'campaigns.json');
const INQUIRIES_FILE = path.join(DATA_DIR, 'inquiries.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const REVIEWS_FILE = path.join(DATA_DIR, 'customer_reviews.json');
const RECENT_WORK_FILE = path.join(DATA_DIR, 'recent_work.json');

// Meta Graph API active supported version (v26.0 current; v19.0/v20.0 retired)
const META_GRAPH_VERSION = 'v26.0';

// Priority 1: Strictly authorized admin emails
const AUTHORIZED_ADMIN_EMAILS = [
  'orghosimsung@gmail.com',
  'orghosung@gmail.com',
  (process.env.ADMIN_EMAIL || '').trim().toLowerCase()
].filter(Boolean);
const AUTHORIZED_ADMIN_EMAIL = AUTHORIZED_ADMIN_EMAILS[0];

function isAuthorizedAdminEmail(email) {
  if (!email || typeof email !== 'string') return false;
  return AUTHORIZED_ADMIN_EMAILS.includes(email.trim().toLowerCase());
}

// Cryptographic session secret
const initialSettings = fs.existsSync(SETTINGS_FILE) ? JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) : {};
const SESSION_SECRET = (process.env.ADMIN_SESSION_SECRET || '').trim() || initialSettings.adminSessionSecret || (() => {
  const generated = crypto.randomBytes(32).toString('hex');
  initialSettings.adminSessionSecret = generated;
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(initialSettings, null, 2), 'utf8');
  } catch (_) {}
  return generated;
})();

// In-memory brute-force protection
const loginAttempts = new Map(); // ip -> { count, lockedUntil }

// Priority 4: Publishing concurrency mutex locks to prevent duplicate publication race conditions
const activePublishingLocks = new Set();

// Startup Admin Passcode management
// If ADMIN_PASSCODE is not set in environment, generate a secure random one for initial boot
let dynamicAdminPasscode = process.env.ADMIN_PASSCODE ? process.env.ADMIN_PASSCODE.trim() : null;
if (!dynamicAdminPasscode) {
  // Check if previously stored generated hash exists in settings
  const currentSettings = fs.existsSync(SETTINGS_FILE) ? JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) : {};
  if (currentSettings.adminPasscodeHash && currentSettings.adminPasscodeSalt) {
    // Hashed credentials present
  } else {
    // Generate secure temporary passcode
    dynamicAdminPasscode = 'LBH-' + crypto.randomBytes(8).toString('hex') + '!' + Math.floor(100 + Math.random() * 900);
    console.log('\n=============================================================');
    console.log('[SECURITY NOTICE] No ADMIN_PASSCODE environment variable detected.');
    console.log(`Generated secure administrator passcode for ${AUTHORIZED_ADMIN_EMAIL}:`);
    console.log(`>>> ${dynamicAdminPasscode} <<<`);
    console.log('To persist a permanent passcode, set ADMIN_PASSCODE in your environment/.env.');
    console.log('=============================================================\n');
  }
}

// Atomic file writing helper to prevent data corruption during server restarts/crashes
function writeJsonAtomic(filePath, data) {
  const tmpFile = `${filePath}.tmp.${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpFile, filePath);
    return true;
  } catch (err) {
    console.error(`Atomic write failed for ${filePath}:`, err);
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch (_) {}
    return false;
  }
}

function readJson(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const data = fs.readFileSync(file, 'utf8');
    return JSON.parse(data);
  } catch (err) {
    console.error(`Error reading ${file}:`, err);
    return null;
  }
}

// Initialize storage files if they don't exist
function initStorage() {
  if (!fs.existsSync(CAMPAIGNS_FILE)) {
    const defaultCampaigns = [
      {
        id: 'camp-welcome-sylhet',
        title: 'Sylhet Local Errands & Assistance Campaign',
        serviceCategory: 'Local Assistance',
        targetAudience: 'Sylhet Residents & Expatriate Families',
        goal: 'Brand Awareness & WhatsApp Inquiries',
        aspectRatio: '1:1',
        headline: 'Need something taken care of in Sylhet?',
        hook: 'From hospital visits to grocery pickups and bill payments, we have got you covered.',
        bodyCopy: 'Life gets busy, but you don\'t have to handle everything alone. Allora provides trustworthy, verified local hands right across Sylhet. Whether you are living locally or taking care of family from abroad, tell us what you need.\n\n✓ Transparent pricing\n✓ Real-time task updates on WhatsApp\n✓ Fast and dependable assistance',
        callToAction: 'Message us on WhatsApp to discuss your task today!',
        hashtags: ['#Sylhet', '#Allora', '#SylhetServices', '#LocalHelp', '#LifeMadeLighter'],
        graphicData: {
          bannerType: 'services_highlight',
          headline: 'Your Reliable Hands in Sylhet',
          subhead: 'Errands • Pickups • Local Support',
          accentColor: '#E98272',
          bgColor: '#172C27',
          textColor: '#F4F0E7',
          badgeText: 'Verified Local Service'
        },
        status: 'draft',
        approval: {
          approved: false,
          approvedAt: null,
          approvedBy: null
        },
        platforms: ['facebook', 'instagram'],
        scheduledFor: null,
        publishedAt: null,
        metaPublishResult: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: 'camp-web-dev',
        title: 'New Service: Website Design for Small Businesses',
        serviceCategory: 'Digital Solutions',
        targetAudience: 'Local Shop Owners, Doctors, Consultants & Entrepreneurs',
        goal: 'Lead Generation',
        aspectRatio: '1:1',
        headline: 'Give Your Business a Professional Website',
        hook: 'Stop losing customers to outdated pages or broken contact forms.',
        bodyCopy: 'Allora builds clean, modern, and lightning-fast websites tailored for Sylhet and Bangladesh-wide businesses and service providers.\n\n• Mobile-optimized and responsive\n• Direct WhatsApp chat integration for instant customer inquiries\n• Fast delivery with transparent BDT pricing\n• Optional monthly maintenance & updates\n\nLet\'s build a website you are proud to share.',
        callToAction: 'Chat on WhatsApp: +880 1865-383565 to discuss your website project.',
        hashtags: ['#WebsiteDesignBangladesh', '#Allora', '#DigitalSolutions', '#SylhetBusiness', '#LifeMadeLighter'],
        graphicData: {
          bannerType: 'web_launch',
          headline: 'Modern Websites for Sylhet Businesses',
          subhead: 'Built fast. Designed for results. Easy maintenance.',
          accentColor: '#B49A70',
          bgColor: '#172C27',
          textColor: '#F4F0E7',
          badgeText: 'Digital Solutions'
        },
        status: 'draft',
        approval: {
          approved: false,
          approvedAt: null,
          approvedBy: null
        },
        platforms: ['facebook', 'instagram'],
        scheduledFor: null,
        publishedAt: null,
        metaPublishResult: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    ];
    writeJsonAtomic(CAMPAIGNS_FILE, defaultCampaigns);
  }

  if (!fs.existsSync(SETTINGS_FILE)) {
    const defaultSettings = {
      authorizedAdminEmail: AUTHORIZED_ADMIN_EMAIL,
      facebookPageId: process.env.META_PAGE_ID || '',
      instagramAccountId: process.env.META_INSTAGRAM_ACCOUNT_ID || '',
      metaAppId: process.env.META_APP_ID || '',
      metaPageAccessToken: process.env.META_PAGE_ACCESS_TOKEN || '',
      metaConnected: false,
      lastCheckedAt: null,
      timezone: 'Asia/Dhaka'
    };
    writeJsonAtomic(SETTINGS_FILE, defaultSettings);
  }

  if (!fs.existsSync(SESSIONS_FILE)) {
    writeJsonAtomic(SESSIONS_FILE, {});
  }

  if (!fs.existsSync(INQUIRIES_FILE)) {
    writeJsonAtomic(INQUIRIES_FILE, []);
  }

  if (!fs.existsSync(REVIEWS_FILE)) {
    writeJsonAtomic(REVIEWS_FILE, []);
  }

  if (!fs.existsSync(RECENT_WORK_FILE)) {
    const nowIso = new Date().toISOString();
    const defaultRecentWork = [
      {
        id: 'job-01',
        jobNumber: 'JOB 01',
        title: '[INSERT ACTUAL COMPLETED ERRAND]',
        category: '[INSERT CATEGORY]',
        description: '[INSERT FACTUAL DESCRIPTION]',
        location: 'Sylhet, Bangladesh',
        status: 'Completed',
        imageUrl: '',
        updatedAt: nowIso
      },
      {
        id: 'job-02',
        jobNumber: 'JOB 02',
        title: '[INSERT ACTUAL COMPLETED ERRAND]',
        category: '[INSERT CATEGORY]',
        description: '[INSERT FACTUAL DESCRIPTION]',
        location: 'Sylhet, Bangladesh',
        status: 'Completed',
        imageUrl: '',
        updatedAt: nowIso
      }
    ];
    writeJsonAtomic(RECENT_WORK_FILE, defaultRecentWork);
  }
}

initStorage();

// ----------------- FIRESTORE PERSISTENT CLOUD STORAGE -----------------
let firestoreDb = null;
const firestoreStatus = { connected: false, databaseId: null, error: null };

try {
  const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(firebaseConfigPath)) {
    const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));
    const firebaseApp = initializeApp(firebaseConfig);
    const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
    firestoreDb = getFirestore(firebaseApp, dbId);
    firestoreStatus.databaseId = dbId;
    console.log('[Firestore] Connected to persistent database:', dbId);
  }
} catch (err) {
  console.warn('[Firestore] Initialization warning:', err.message);
  firestoreStatus.error = err.message;
}

async function getStoredCampaigns() {
  if (isCloudSqlConfigured()) {
    try {
      const sqlRows = await sqlGetCampaigns();
      if (sqlRows.length > 0) {
        writeJsonAtomic(CAMPAIGNS_FILE, sqlRows);
        return sqlRows;
      }
      // Seed Cloud SQL from Firestore/local cache on first request if empty
      const seedRows = await getFirestoreOrLocalCampaigns();
      for (const camp of seedRows) {
        await sqlUpsertCampaign(camp).catch(() => {});
      }
      return seedRows;
    } catch (err) {
      console.warn('[Cloud SQL] Error querying campaigns, falling back:', err.message);
    }
  }
  return getFirestoreOrLocalCampaigns();
}

async function getFirestoreOrLocalCampaigns() {
  if (firestoreDb) {
    try {
      const snap = await getDocs(collection(firestoreDb, 'campaigns'));
      firestoreStatus.connected = true;
      if (snap.docs.length > 0) {
        const campaigns = snap.docs.map(d => d.data());
        campaigns.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        writeJsonAtomic(CAMPAIGNS_FILE, campaigns);
        return campaigns;
      } else {
        const localCampaigns = readJson(CAMPAIGNS_FILE) || [];
        if (localCampaigns.length > 0) {
          for (const camp of localCampaigns) {
            await setDoc(doc(firestoreDb, 'campaigns', camp.id), camp).catch(() => {});
          }
        }
        return localCampaigns;
      }
    } catch (err) {
      console.warn('[Firestore] Error querying campaigns, using local cache:', err.message);
    }
  }
  return readJson(CAMPAIGNS_FILE) || [];
}

async function persistCampaign(campaign) {
  const campaigns = readJson(CAMPAIGNS_FILE) || [];
  const idx = campaigns.findIndex(c => c.id === campaign.id);
  if (idx >= 0) {
    campaigns[idx] = campaign;
  } else {
    campaigns.unshift(campaign);
  }
  writeJsonAtomic(CAMPAIGNS_FILE, campaigns);

  if (isCloudSqlConfigured()) {
    try {
      await sqlUpsertCampaign(campaign);
    } catch (err) {
      console.error(`[Cloud SQL] Failed to persist campaign ${campaign.id}:`, err.message);
    }
  }

  if (firestoreDb) {
    try {
      await setDoc(doc(firestoreDb, 'campaigns', campaign.id), campaign);
      firestoreStatus.connected = true;
    } catch (err) {
      console.error(`[Firestore] Failed to persist campaign ${campaign.id}:`, err.message);
    }
  }
  return campaign;
}

async function removeStoredCampaign(campaignId) {
  let campaigns = readJson(CAMPAIGNS_FILE) || [];
  campaigns = campaigns.filter(c => c.id !== campaignId);
  writeJsonAtomic(CAMPAIGNS_FILE, campaigns);

  if (isCloudSqlConfigured()) {
    try {
      await sqlDeleteCampaign(campaignId);
    } catch (err) {
      console.error(`[Cloud SQL] Failed to delete campaign ${campaignId}:`, err.message);
    }
  }

  if (firestoreDb) {
    try {
      await deleteDoc(doc(firestoreDb, 'campaigns', campaignId));
      firestoreStatus.connected = true;
    } catch (err) {
      console.error(`[Firestore] Failed to delete campaign ${campaignId}:`, err.message);
    }
  }
}

async function getFirestoreOrLocalInquiries() {
  if (firestoreDb) {
    try {
      const snap = await getDocs(collection(firestoreDb, 'inquiries'));
      firestoreStatus.connected = true;
      if (snap.docs.length > 0) {
        const inquiries = snap.docs.map(d => d.data());
        inquiries.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        writeJsonAtomic(INQUIRIES_FILE, inquiries);
        return inquiries;
      } else {
        const localInquiries = readJson(INQUIRIES_FILE) || [];
        if (localInquiries.length > 0) {
          for (const inq of localInquiries) {
            await setDoc(doc(firestoreDb, 'inquiries', inq.id), inq).catch(() => {});
          }
        }
        return localInquiries;
      }
    } catch (err) {
      console.warn('[Firestore] Error querying inquiries, using local cache:', err.message);
    }
  }
  const local = readJson(INQUIRIES_FILE) || [];
  local.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return local;
}

async function getStoredInquiries() {
  if (isCloudSqlConfigured()) {
    try {
      const sqlRows = await sqlGetInquiries();
      if (sqlRows.length > 0) {
        writeJsonAtomic(INQUIRIES_FILE, sqlRows);
        return sqlRows;
      }
      const seedRows = await getFirestoreOrLocalInquiries();
      for (const inq of seedRows) {
        await sqlUpsertInquiry(inq).catch(() => {});
      }
      return seedRows;
    } catch (err) {
      console.warn('[Cloud SQL] Error querying inquiries, falling back:', err.message);
    }
  }
  return getFirestoreOrLocalInquiries();
}

async function persistInquiry(inquiry) {
  const inquiries = readJson(INQUIRIES_FILE) || [];
  const idx = inquiries.findIndex(i => i.id === inquiry.id);
  if (idx >= 0) {
    inquiries[idx] = inquiry;
  } else {
    inquiries.unshift(inquiry);
  }
  writeJsonAtomic(INQUIRIES_FILE, inquiries);

  if (isCloudSqlConfigured()) {
    try {
      await sqlUpsertInquiry(inquiry);
    } catch (err) {
      console.error(`[Cloud SQL] Failed to persist inquiry ${inquiry.id}:`, err.message);
    }
  }

  if (firestoreDb) {
    try {
      await setDoc(doc(firestoreDb, 'inquiries', inquiry.id), inquiry);
      firestoreStatus.connected = true;
    } catch (err) {
      console.error(`[Firestore] Failed to persist inquiry ${inquiry.id}:`, err.message);
    }
  }
  return inquiry;
}

async function removeStoredInquiry(inquiryId) {
  let inquiries = readJson(INQUIRIES_FILE) || [];
  inquiries = inquiries.filter(i => i.id !== inquiryId);
  writeJsonAtomic(INQUIRIES_FILE, inquiries);

  if (isCloudSqlConfigured()) {
    try {
      await sqlDeleteInquiry(inquiryId);
    } catch (err) {
      console.error(`[Cloud SQL] Failed to delete inquiry ${inquiryId}:`, err.message);
    }
  }

  if (firestoreDb) {
    try {
      await deleteDoc(doc(firestoreDb, 'inquiries', inquiryId));
      firestoreStatus.connected = true;
    } catch (err) {
      console.error(`[Firestore] Failed to delete inquiry ${inquiryId}:`, err.message);
    }
  }
}

async function getFirestoreOrLocalReviews() {
  if (firestoreDb) {
    try {
      const snap = await getDocs(collection(firestoreDb, 'customer_reviews'));
      firestoreStatus.connected = true;
      if (snap.docs.length > 0) {
        const reviews = snap.docs.map(d => d.data());
        reviews.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        writeJsonAtomic(REVIEWS_FILE, reviews);
        return reviews;
      } else {
        const localReviews = readJson(REVIEWS_FILE) || [];
        if (localReviews.length > 0) {
          for (const rev of localReviews) {
            await setDoc(doc(firestoreDb, 'customer_reviews', rev.id), rev).catch(() => {});
          }
        }
        return localReviews;
      }
    } catch (err) {
      console.warn('[Firestore] Error querying customer_reviews, using local cache:', err.message);
    }
  }
  const local = readJson(REVIEWS_FILE) || [];
  local.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return local;
}

async function getStoredReviews() {
  if (isCloudSqlConfigured()) {
    try {
      const sqlRows = await sqlGetReviews();
      if (sqlRows.length > 0) {
        writeJsonAtomic(REVIEWS_FILE, sqlRows);
        return sqlRows;
      }
      const seedRows = await getFirestoreOrLocalReviews();
      for (const rev of seedRows) {
        await sqlUpsertReview(rev).catch(() => {});
      }
      return seedRows;
    } catch (err) {
      console.warn('[Cloud SQL] Error querying reviews, falling back:', err.message);
    }
  }
  return getFirestoreOrLocalReviews();
}

async function persistReview(review) {
  const reviews = readJson(REVIEWS_FILE) || [];
  const idx = reviews.findIndex(r => r.id === review.id);
  if (idx >= 0) {
    reviews[idx] = review;
  } else {
    reviews.unshift(review);
  }
  writeJsonAtomic(REVIEWS_FILE, reviews);

  if (isCloudSqlConfigured()) {
    try {
      await sqlUpsertReview(review);
    } catch (err) {
      console.error(`[Cloud SQL] Failed to persist review ${review.id}:`, err.message);
    }
  }

  if (firestoreDb) {
    try {
      await setDoc(doc(firestoreDb, 'customer_reviews', review.id), review);
      firestoreStatus.connected = true;
    } catch (err) {
      console.error(`[Firestore] Failed to persist review ${review.id}:`, err.message);
    }
  }
  return review;
}

async function removeStoredReview(reviewId) {
  let reviews = readJson(REVIEWS_FILE) || [];
  reviews = reviews.filter(r => r.id !== reviewId);
  writeJsonAtomic(REVIEWS_FILE, reviews);

  if (isCloudSqlConfigured()) {
    try {
      await sqlDeleteReview(reviewId);
    } catch (err) {
      console.error(`[Cloud SQL] Failed to delete review ${reviewId}:`, err.message);
    }
  }

  if (firestoreDb) {
    try {
      await deleteDoc(doc(firestoreDb, 'customer_reviews', reviewId));
      firestoreStatus.connected = true;
    } catch (err) {
      console.error(`[Firestore] Failed to delete review ${reviewId}:`, err.message);
    }
  }
}

async function getFirestoreOrLocalRecentWork() {
  if (firestoreDb) {
    try {
      const snap = await getDocs(collection(firestoreDb, 'recent_work'));
      firestoreStatus.connected = true;
      if (snap.docs.length > 0) {
        const items = snap.docs.map(d => d.data());
        items.sort((a, b) => String(a.id).localeCompare(String(b.id)));
        writeJsonAtomic(RECENT_WORK_FILE, items);
        return items;
      } else {
        const localWork = readJson(RECENT_WORK_FILE) || [];
        if (localWork.length > 0) {
          for (const item of localWork) {
            await setDoc(doc(firestoreDb, 'recent_work', item.id), item).catch(() => {});
          }
        }
        return localWork;
      }
    } catch (err) {
      console.warn('[Firestore] Error querying recent_work, using local cache:', err.message);
    }
  }
  const local = readJson(RECENT_WORK_FILE) || [];
  local.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return local;
}

async function getStoredRecentWork() {
  if (isCloudSqlConfigured()) {
    try {
      const sqlRows = await sqlGetRecentWork();
      if (sqlRows.length > 0) {
        writeJsonAtomic(RECENT_WORK_FILE, sqlRows);
        return sqlRows;
      }
      const seedRows = await getFirestoreOrLocalRecentWork();
      for (const item of seedRows) {
        await sqlUpsertRecentWorkItem(item).catch(() => {});
      }
      return seedRows;
    } catch (err) {
      console.warn('[Cloud SQL] Error querying recent_work, falling back:', err.message);
    }
  }
  return getFirestoreOrLocalRecentWork();
}

async function persistRecentWorkItem(item) {
  const items = readJson(RECENT_WORK_FILE) || [];
  const idx = items.findIndex(w => w.id === item.id);
  if (idx >= 0) {
    items[idx] = item;
  } else {
    items.push(item);
  }
  items.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  writeJsonAtomic(RECENT_WORK_FILE, items);

  if (isCloudSqlConfigured()) {
    try {
      await sqlUpsertRecentWorkItem(item);
    } catch (err) {
      console.error(`[Cloud SQL] Failed to persist recent_work ${item.id}:`, err.message);
    }
  }

  if (firestoreDb) {
    try {
      await setDoc(doc(firestoreDb, 'recent_work', item.id), item);
      firestoreStatus.connected = true;
    } catch (err) {
      console.error(`[Firestore] Failed to persist recent_work ${item.id}:`, err.message);
    }
  }
  return item;
}

async function getStoredReputationConfig() {
  const settings = readJson(SETTINGS_FILE) || {};
  let config = settings.reputationConfig || null;

  if (isCloudSqlConfigured()) {
    try {
      const sqlConfig = await sqlGetReputationConfig();
      if (sqlConfig) {
        config = sqlConfig;
        settings.reputationConfig = config;
        writeJsonAtomic(SETTINGS_FILE, settings);
      }
    } catch (err) {
      console.warn('[Cloud SQL] Notice loading reputation config:', err.message);
    }
  }

  if (!config && firestoreDb) {
    try {
      const snap = await getDoc(doc(firestoreDb, 'settings', 'reputation'));
      if (snap.exists()) {
        config = snap.data();
        settings.reputationConfig = config;
        writeJsonAtomic(SETTINGS_FILE, settings);
        if (isCloudSqlConfigured()) {
          await sqlUpsertReputationConfig(config).catch(() => {});
        }
      }
    } catch (err) {
      console.warn('[Firestore] Notice loading reputation config:', err.message);
    }
  }
  return {
    googleLocationId: config?.googleLocationId || '',
    googleReviewUrl: config?.googleReviewUrl || '',
    trustpilotProfileUrl: config?.trustpilotProfileUrl || '',
    trustpilotBusinessUnitId: config?.trustpilotBusinessUnitId || '',
    trustpilotTemplateId: config?.trustpilotTemplateId || '',
    trustpilotWidgetLocale: config?.trustpilotWidgetLocale || 'en-US',
    trustpilotWidgetHeight: config?.trustpilotWidgetHeight || '240px',
    trustpilotWidgetTheme: config?.trustpilotWidgetTheme || 'light',
    trustpilotEnabled: Boolean(config?.trustpilotEnabled),
    updatedAt: config?.updatedAt || null
  };
}

async function persistReputationConfig(nextConfig) {
  const settings = readJson(SETTINGS_FILE) || {};
  settings.reputationConfig = nextConfig;
  writeJsonAtomic(SETTINGS_FILE, settings);

  if (isCloudSqlConfigured()) {
    try {
      await sqlUpsertReputationConfig(nextConfig);
    } catch (err) {
      console.error('[Cloud SQL] Failed to persist reputation config:', err.message);
    }
  }

  if (firestoreDb) {
    try {
      await setDoc(doc(firestoreDb, 'settings', 'reputation'), nextConfig);
      firestoreStatus.connected = true;
    } catch (err) {
      console.error('[Firestore] Failed to persist reputation config:', err.message);
    }
  }
  return nextConfig;
}

// Timing-safe string comparison to protect against timing attacks
function timingSafeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Fake comparison to avoid timing leak on length
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

// Secure cryptographic passcode hashing using scrypt (no plaintext storage)
function hashPasscode(passcode, salt = null) {
  if (!salt) {
    salt = crypto.randomBytes(16).toString('hex');
  }
  const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPasscode(enteredPasscode) {
  const cleanEntered = enteredPasscode ? enteredPasscode.trim() : '';
  if (!cleanEntered) return false;

  const settings = readJson(SETTINGS_FILE) || {};

  // 1. Check environment variable (highest priority)
  if (process.env.ADMIN_PASSCODE && timingSafeCompare(cleanEntered, process.env.ADMIN_PASSCODE.trim())) {
    return true;
  }

  // 2. Check cryptographically hashed credentials in settings
  if (settings.adminPasscodeHash && settings.adminPasscodeSalt) {
    try {
      const computed = crypto.scryptSync(cleanEntered, settings.adminPasscodeSalt, 64).toString('hex');
      if (timingSafeCompare(computed, settings.adminPasscodeHash)) {
        return true;
      }
    } catch (_) {}
  }

  // 3. Check dynamic runtime fallback
  if (dynamicAdminPasscode && timingSafeCompare(cleanEntered, dynamicAdminPasscode.trim())) {
    return true;
  }

  return false;
}

// Priority 2: Protect private data directory from ANY direct public HTTP access
app.use('/data', (req, res) => {
  return res.status(403).json({
    error: 'Access forbidden: Internal database files cannot be accessed via public web routes.'
  });
});

// Middleware
app.use('/assets', express.static(path.join(__dirname, 'assets')));
app.use(cors({
  origin: true,
  credentials: true
}));

// Webhook raw body capture for Instagram webhooks (preserves exact binary payload for HMAC-SHA256 signature validation)
app.use('/webhooks/instagram', express.raw({
  type: '*/*',
  limit: '10mb'
}));

// Standard JSON and URL-encoded body parsers for all application routes
app.use(express.json({
  limit: '25mb',
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use(cookieParser(SESSION_SECRET));

// Safe handling for malformed JSON payloads
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    if (req.path.startsWith('/webhooks/')) {
      return res.status(400).json({ error: 'Bad Request: Malformed JSON payload' });
    }
    return res.status(400).json({ error: 'Bad Request: Malformed JSON payload' });
  }
  next(err);
});

// ----------------- BACKEND API HEALTH CHECK -----------------
app.get('/api/health', async (req, res) => {
  let firestoreConnected = false;
  if (firestoreDb) {
    try {
      const snap = await getDocs(collection(firestoreDb, 'system'));
      firestoreConnected = true;
    } catch (err) {
      firestoreConnected = firestoreStatus.connected || false;
    }
  }

  const campaigns = await getStoredCampaigns();
  const inquiries = await getStoredInquiries();
  const reviews = await getStoredReviews();
  const recentWork = await getStoredRecentWork();
  const settings = readJson(SETTINGS_FILE) || {};

  return res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: Math.floor(process.uptime()),
    environment: process.env.NODE_ENV || 'development',
    firestore: {
      connected: firestoreConnected || firestoreStatus.connected,
      databaseId: firestoreStatus.databaseId || null,
      error: firestoreStatus.error || null
    },
    storage: {
      campaignsOnline: campaigns.length,
      inquiriesOnline: inquiries.length,
      reviewsOnline: reviews.length,
      approvedReviewsOnline: reviews.filter(r => r.status === 'approved').length,
      recentWorkOnline: recentWork.length,
      mode: firestoreDb ? 'firestore_persistent' : 'local_file'
    },
    credentialsConfigured: {
      adminEmail: Boolean(process.env.ADMIN_EMAIL || AUTHORIZED_ADMIN_EMAIL),
      adminPasscode: Boolean(process.env.ADMIN_PASSCODE || settings.adminPasscodeHash),
      adminSessionSecret: Boolean(process.env.ADMIN_SESSION_SECRET || settings.adminSessionSecret),
      metaAppId: Boolean(process.env.META_APP_ID || settings.metaAppId),
      metaPageId: Boolean(process.env.META_PAGE_ID || settings.facebookPageId),
      metaPageAccessToken: Boolean(process.env.META_PAGE_ACCESS_TOKEN || settings.metaPageAccessToken),
      metaInstagramAccountId: Boolean(process.env.META_INSTAGRAM_ACCOUNT_ID || settings.instagramAccountId),
      metaAppSecret: Boolean(process.env.META_APP_SECRET),
      metaWebhookVerifyToken: Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN)
    },
    metaStatus: {
      graphApiVersion: META_GRAPH_VERSION,
      connected: settings.metaConnected || false,
      channels: {
        facebookPages: settings.metaConnected ? 'Active' : 'Pending Credentials',
        instagramPublishing: settings.metaConnected ? 'Active' : 'Pending Credentials',
        messenger: 'Pending Pages Messaging Permission',
        whatsApp: 'Active (Direct Chat Integration: +880 1865-383565)',
        metaAdvertising: 'Pending Marketing API Ads Token'
      }
    },
    webhooks: {
      endpoint: '/webhooks/instagram',
      status: (process.env.META_WEBHOOK_VERIFY_TOKEN && process.env.META_APP_SECRET) ? 'active' : 'standby'
    }
  });
});

// Priority 1: Secure Session Management & Expiration (30 Days Persistent Lifetime)
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

async function getActiveSessionAsync(req) {
  // Check httpOnly cookie first, then Bearer header
  let token = req.cookies?.lbh_admin_session;
  if (!token) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    }
  }

  if (!token) return null;

  const now = Date.now();
  let session = null;

  // 1. Check local cache
  const sessions = readJson(SESSIONS_FILE) || {};
  if (sessions[token]) {
    session = sessions[token];
  }

  // 2. Check Cloud SQL session store
  if (!session && isCloudSqlConfigured()) {
    try {
      const sqlSess = await sqlGetAdminSession(token);
      if (sqlSess) {
        session = {
          email: sqlSess.email,
          isAdmin: sqlSess.isAdmin,
          createdAt: Number(sqlSess.createdAt),
          lastActiveAt: Number(sqlSess.lastActiveAt),
          ip: sqlSess.ip,
          userAgent: sqlSess.userAgent
        };
        sessions[token] = session;
        writeJsonAtomic(SESSIONS_FILE, sessions);
      }
    } catch (err) {
      console.warn('[Cloud SQL] Session recovery lookup notice:', err.message);
    }
  }

  // 3. Check Firestore if not found locally (survives container restarts/redeployments)
  if (!session && firestoreDb) {
    try {
      const snap = await getDoc(doc(firestoreDb, 'sessions', token));
      if (snap.exists()) {
        session = snap.data();
        sessions[token] = session;
        writeJsonAtomic(SESSIONS_FILE, sessions);
      }
    } catch (err) {
      console.warn('[Firestore] Session recovery lookup notice:', err.message);
    }
  }

  if (!session) return null;

  // Check 30-day lifetime expiry
  if (now - session.createdAt > SESSION_LIFETIME_MS) {
    delete sessions[token];
    writeJsonAtomic(SESSIONS_FILE, sessions);
    if (isCloudSqlConfigured()) {
      sqlDeleteAdminSession(token).catch(() => {});
    }
    if (firestoreDb) {
      deleteDoc(doc(firestoreDb, 'sessions', token)).catch(() => {});
    }
    return null;
  }

  // Update sliding activity timestamp
  session.lastActiveAt = now;
  sessions[token] = session;
  writeJsonAtomic(SESSIONS_FILE, sessions);

  return { ...session, token };
}

function getActiveSession(req) {
  let token = req.cookies?.lbh_admin_session;
  if (!token) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    }
  }

  if (!token) return null;

  const sessions = readJson(SESSIONS_FILE) || {};
  const session = sessions[token];
  if (!session) return null;

  const now = Date.now();
  if (now - session.createdAt > SESSION_LIFETIME_MS) {
    delete sessions[token];
    writeJsonAtomic(SESSIONS_FILE, sessions);
    return null;
  }

  session.lastActiveAt = now;
  sessions[token] = session;
  return { ...session, token };
}

async function requireAdmin(req, res, next) {
  const session = await getActiveSessionAsync(req);
  if (!session || !session.isAdmin || !isAuthorizedAdminEmail(session.email)) {
    return res.status(401).json({
      error: 'Unauthorized: Administrator authentication required.',
      code: 'UNAUTHORIZED_ADMIN'
    });
  }
  req.adminSession = session;
  next();
}

// ----------------- AUTH ENDPOINTS (Priority 1) -----------------
app.post('/api/auth/login', async (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || 'unknown';
  const now = Date.now();

  // Brute-force check
  const attemptInfo = loginAttempts.get(clientIp) || { count: 0, lockedUntil: 0 };
  if (attemptInfo.lockedUntil > now) {
    const remainingSeconds = Math.ceil((attemptInfo.lockedUntil - now) / 1000);
    return res.status(429).json({
      error: `Too many failed login attempts. Account temporarily locked. Please try again in ${remainingSeconds} seconds.`
    });
  }

  const { email, passcode } = req.body;
  if (!email || !passcode) {
    return res.status(400).json({ error: 'Both administrator email and passcode are required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();

  // Strict administrator email check
  if (!isAuthorizedAdminEmail(normalizedEmail)) {
    attemptInfo.count += 1;
    if (attemptInfo.count >= 5) {
      attemptInfo.lockedUntil = now + 15 * 60 * 1000; // 15-minute lockout
    }
    loginAttempts.set(clientIp, attemptInfo);

    return res.status(403).json({
      error: `Access denied. ${email} is not authorized to access this administration area.`
    });
  }

  // Verify passcode using secure hash or environment configuration
  if (!verifyPasscode(passcode)) {
    attemptInfo.count += 1;
    if (attemptInfo.count >= 5) {
      attemptInfo.lockedUntil = now + 15 * 60 * 1000;
    }
    loginAttempts.set(clientIp, attemptInfo);

    return res.status(401).json({
      error: 'Invalid administrator passcode. Please enter the correct admin secret.'
    });
  }

  // Reset login attempts on success
  loginAttempts.delete(clientIp);

  // Generate cryptographically secure random session token (Priority 1)
  const token = 'lbh_' + crypto.randomBytes(32).toString('hex');
  const sessions = readJson(SESSIONS_FILE) || {};

  const sessionData = {
    email: normalizedEmail,
    isAdmin: true,
    createdAt: Date.now(),
    lastActiveAt: Date.now(),
    ip: clientIp,
    userAgent: req.headers['user-agent'] || 'unknown'
  };

  // 1. Cache session locally
  sessions[token] = sessionData;
  writeJsonAtomic(SESSIONS_FILE, sessions);

  // 2. Persist session to Cloud SQL
  if (isCloudSqlConfigured()) {
    try {
      await sqlUpsertAdminSession(token, sessionData);
    } catch (err) {
      console.warn('[Cloud SQL] Session persist notice:', err.message);
    }
  }

  // 3. Persist session to Firestore (survives container restarts/redeployments)
  if (firestoreDb) {
    try {
      await setDoc(doc(firestoreDb, 'sessions', token), sessionData);
    } catch (err) {
      console.warn('[Firestore] Session persist notice:', err.message);
    }
  }

  // 4. Set persistent, secure 30-day httpOnly session cookie
  const isHttps = Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production');
  res.cookie('lbh_admin_session', token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    maxAge: SESSION_LIFETIME_MS,
    expires: new Date(Date.now() + SESSION_LIFETIME_MS),
    path: '/'
  });

  // Handle standard form submit vs AJAX fetch
  if (req.is('application/x-www-form-urlencoded') || (req.headers.accept && !req.headers.accept.includes('application/json') && !req.is('json'))) {
    return res.redirect('/admin');
  }

  return res.json({
    success: true,
    redirect: '/admin',
    token,
    user: {
      email: normalizedEmail,
      role: 'Administrator',
      name: 'Orgho (Allora Admin)'
    }
  });
});

// Firebase Auth Google Sign-In Verification & User Synchronization
app.post('/api/auth/firebase', async (req, res) => {
  const authHeader = req.headers.authorization;
  const bodyToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
  const idToken = (authHeader && authHeader.startsWith('Bearer '))
    ? authHeader.split('Bearer ')[1].trim()
    : bodyToken;

  if (!idToken) {
    return res.status(401).json({ error: 'Unauthorized: Missing token' });
  }

  try {
    const decodedToken = await adminAuth.verifyIdToken(idToken);
    const email = (decodedToken.email || '').trim().toLowerCase();
    const isAdmin = isAuthorizedAdminEmail(email);

    if (isCloudSqlConfigured() && decodedToken.uid) {
      await getOrCreateUser(
        decodedToken.uid,
        email,
        decodedToken.name || null,
        isAdmin ? 'admin' : 'customer'
      );
    }

    if (!isAdmin) {
      return res.status(403).json({
        error: `Access denied. ${email || 'This account'} is not authorized to access the administrator workspace.`
      });
    }

    const clientIp = req.ip || req.connection?.remoteAddress || 'unknown';
    const token = 'lbh_' + crypto.randomBytes(32).toString('hex');
    const sessions = readJson(SESSIONS_FILE) || {};
    const sessionData = {
      email,
      isAdmin: true,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      ip: clientIp,
      userAgent: req.headers['user-agent'] || 'unknown'
    };

    sessions[token] = sessionData;
    writeJsonAtomic(SESSIONS_FILE, sessions);

    if (isCloudSqlConfigured()) {
      await sqlUpsertAdminSession(token, sessionData).catch((err) => {
        console.warn('[Cloud SQL] Session persist notice:', err.message);
      });
    }

    if (firestoreDb) {
      await setDoc(doc(firestoreDb, 'sessions', token), sessionData).catch((err) => {
        console.warn('[Firestore] Session persist notice:', err.message);
      });
    }

    const isHttps = Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production');
    res.cookie('lbh_admin_session', token, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? 'none' : 'lax',
      maxAge: SESSION_LIFETIME_MS,
      expires: new Date(Date.now() + SESSION_LIFETIME_MS),
      path: '/'
    });

    return res.json({
      success: true,
      redirect: '/admin',
      token,
      user: {
        uid: decodedToken.uid,
        email,
        role: 'Administrator',
        name: decodedToken.name || 'Orgho (Allora Admin)'
      }
    });
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
});

// Authenticated Firebase user profile endpoint synced with Cloud SQL
app.get('/api/user/me', requireAuth, async (req, res) => {
  try {
    const email = (req.user?.email || '').trim().toLowerCase();
    const uid = req.user?.uid || '';
    const userRecord = isCloudSqlConfigured() && uid
      ? await getOrCreateUser(uid, email, req.user?.name || null, isAuthorizedAdminEmail(email) ? 'admin' : 'customer')
      : null;

    return res.json({
      authenticated: true,
      user: {
        uid,
        email,
        name: req.user?.name || userRecord?.displayName || 'Allora User',
        role: userRecord?.role || (isAuthorizedAdminEmail(email) ? 'admin' : 'customer')
      }
    });
  } catch (error) {
    console.error('Failed to sync authenticated user:', error);
    return res.status(500).json({ error: error.message || 'Failed to load user profile.' });
  }
});

app.get('/api/auth/me', async (req, res) => {
  const session = await getActiveSessionAsync(req);
  if (!session || !isAuthorizedAdminEmail(session.email)) {
    return res.status(401).json({ authenticated: false });
  }
  return res.json({
    authenticated: true,
    user: {
      email: session.email,
      role: 'Administrator',
      name: 'Orgho (Allora Admin)'
    }
  });
});

app.post('/api/auth/logout', async (req, res) => {
  let token = req.cookies?.lbh_admin_session;
  if (!token) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    }
  }

  if (token) {
    const sessions = readJson(SESSIONS_FILE) || {};
    delete sessions[token];
    writeJsonAtomic(SESSIONS_FILE, sessions);

    if (isCloudSqlConfigured()) {
      await sqlDeleteAdminSession(token).catch(() => {});
    }

    if (firestoreDb) {
      try {
        await deleteDoc(doc(firestoreDb, 'sessions', token));
      } catch (_) {}
    }
  }

  res.clearCookie('lbh_admin_session', { path: '/' });
  return res.json({ success: true, message: 'Logged out successfully' });
});

app.post('/api/auth/change-passcode', requireAdmin, (req, res) => {
  const { currentPasscode, newPasscode } = req.body;
  if (!newPasscode || newPasscode.trim().length < 8) {
    return res.status(400).json({ error: 'New passcode must be at least 8 characters long.' });
  }

  if (!verifyPasscode(currentPasscode)) {
    return res.status(401).json({ error: 'Current passcode is incorrect.' });
  }

  const cleanNewPasscode = newPasscode.trim();

  // 1. Update in-memory environment variable for immediate effect in this running process
  process.env.ADMIN_PASSCODE = cleanNewPasscode;

  // 2. Hash and persist in settings.json (never plaintext)
  const settings = readJson(SETTINGS_FILE) || {};
  const { hash, salt } = hashPasscode(cleanNewPasscode);
  settings.adminPasscodeHash = hash;
  settings.adminPasscodeSalt = salt;
  delete settings.customAdminPasscode; // Remove any plaintext passcode
  settings.passcodeUpdatedAt = new Date().toISOString();
  writeJsonAtomic(SETTINGS_FILE, settings);

  // 3. Update .env file on disk if present
  const envPath = path.join(__dirname, '.env');
  try {
    if (fs.existsSync(envPath)) {
      let envContent = fs.readFileSync(envPath, 'utf8');
      if (envContent.includes('ADMIN_PASSCODE=')) {
        envContent = envContent.replace(/ADMIN_PASSCODE=.*/g, `ADMIN_PASSCODE="${cleanNewPasscode.replace(/"/g, '\\"')}"`);
      } else {
        envContent += `\nADMIN_PASSCODE="${cleanNewPasscode.replace(/"/g, '\\"')}"\n`;
      }
      fs.writeFileSync(envPath, envContent, 'utf8');
    }
  } catch (envErr) {
    console.error('Notice: Could not update .env file:', envErr.message);
  }

  return res.json({
    success: true,
    message: 'Administrator passcode updated successfully across running environment and persistent storage.'
  });
});

// ----------------- DATA PERSISTENCE & BACKUP (Priority 2) -----------------
app.get('/api/backup/export', requireAdmin, async (req, res) => {
  const campaigns = await getStoredCampaigns();
  const inquiries = await getStoredInquiries();
  const reviews = await getStoredReviews();
  const recentWork = await getStoredRecentWork();
  const reputationConfig = await getStoredReputationConfig();
  const settings = readJson(SETTINGS_FILE) || {};

  // Omit sensitive secrets from export for safety
  const safeSettings = {
    authorizedAdminEmail: settings.authorizedAdminEmail,
    facebookPageId: settings.facebookPageId,
    instagramAccountId: settings.instagramAccountId,
    metaAppId: settings.metaAppId,
    hasTokenConfigured: Boolean(settings.metaPageAccessToken),
    timezone: settings.timezone,
    reputationConfig
  };

  const backupPackage = {
    exportedAt: new Date().toISOString(),
    version: '1.2',
    app: 'Allora Concierge & Marketing Workspace',
    campaigns,
    inquiries,
    reviews,
    recentWork,
    settings: safeSettings
  };

  res.setHeader('Content-Disposition', `attachment; filename="allora-workspace-backup-${Date.now()}.json"`);
  res.setHeader('Content-Type', 'application/json');
  return res.json(backupPackage);
});

app.post('/api/backup/restore', requireAdmin, async (req, res) => {
  const { campaigns } = req.body;
  if (!Array.isArray(campaigns)) {
    return res.status(400).json({ error: 'Invalid backup format: "campaigns" array is required.' });
  }

  const existingCampaigns = await getStoredCampaigns();
  const mergedMap = new Map();

  existingCampaigns.forEach(c => mergedMap.set(c.id, c));
  for (const c of campaigns) {
    if (c.id && c.title) {
      const updatedCampaign = {
        ...c,
        updatedAt: new Date().toISOString()
      };
      mergedMap.set(c.id, updatedCampaign);
      await persistCampaign(updatedCampaign);
    }
  }

  const merged = Array.from(mergedMap.values());

  return res.json({
    success: true,
    message: `Restored ${campaigns.length} campaigns successfully. Total campaigns: ${merged.length}.`,
    totalCampaigns: merged.length
  });
});

// ----------------- GEMINI AI GENERATION (Server-Side) -----------------
function getServerGeminiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

async function generateGeminiContentWithRetry(ai, params, maxRetries = 3) {
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      lastError = err;
      const status = err?.status;
      const retryable = status === 429 || status === 503 || status === 500 || !status;
      if (!retryable || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 400 * Math.pow(2, attempt - 1);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

app.post('/api/gemini/generate-campaign', requireAdmin, async (req, res) => {
  try {
    const {
      serviceCategory,
      customTopic,
      targetAudience,
      promotionalGoal,
      tone,
      language
    } = req.body;

    const ai = getServerGeminiClient();
    if (!ai) {
      return res.status(500).json({
        error: 'Gemini API key is not configured on the server. Please check your API key in Settings > Secrets.'
      });
    }

    const prompt = `
You are the senior brand strategist and copywriter for "Allora" (always written "Allora"), a professional personal assistance, local concierge, business solutions, and digital solutions service headquartered in Sylhet, Bangladesh.
Tagline: "Life, made lighter."
Supporting brand statement: "Thoughtful assistance. Everyday convenience. Exceptional care."
Brand personality: sophisticated, trustworthy, approachable, modern, thoughtful, professional, international. Premium in presentation, accessible in transparent BDT pricing. Never sound like a cheap courier company and never make unverified guarantees or claim nationwide physical availability.
Official WhatsApp: +880 1865-383565.
Official Email: littlebighelp28@gmail.com.

Service Coverage Rules:
- Physical assistance and errands operate in Sylhet (subject to availability); physical services outside Sylhet only where a reliable local partner can be confirmed.
- Digital Solutions operate Bangladesh-wide.
- Business Solutions are subject to project scope and operational capacity.

Services & Indicative BDT Pricing Offered:
1. Personal Concierge (৳500–1,500+ BDT; Extended custom quotation): grocery & shopping, restaurant/food pickups, product collection & delivery, pharmacy/medicine collection, gift/flower arrangements, personal purchases, appointment/booking coordination. Service fee and transport expenses quoted separately; advance payment + receipt reconciliation.
2. Local Assistance (৳500–3,000+ BDT; extra stops ৳150–300, waiting ৳150/30min, urgent same-day +25%): location & address verification, local info & guidance, tourist/visitor support, restaurant & venue coordination, transport arrangements in Sylhet.
3. Business Solutions (Minimum starting price: ৳10,000 BDT; ৳10,000–35,000+ BDT / Custom): consultation-led business operations, admin & documentation, customer service support, business coordination, on-site coordination, business development. Defined scope (no unlimited workloads).
4. Digital Solutions (Bangladesh-wide): consultation-based custom websites (৳10,000–৳45,000 BDT, 60% advance / 40% handover; not rigid packages), social media services (৳1,500–৳12,000+), business digital setup (email, Google Business Profile, WhatsApp Business ৳1,000–৳2,500), website maintenance (৳2,000–৳5,500/mo), paid digital consultation from ৳1,500.

Generate a refined, high-converting social media marketing campaign with 3 creative variations tailored for Facebook and Instagram.

Campaign Parameters:
- Selected Category: ${serviceCategory || 'All Services / Brand Awareness'}
- Specific Topic / Offer: ${customTopic || 'Thoughtful everyday assistance and personal concierge care in Sylhet'}
- Target Audience: ${targetAudience || 'Sylhet residents, busy professionals, international visitors, and Non-Resident Bangladeshis supporting family in Sylhet'}
- Promotional Goal: ${promotionalGoal || 'Generate WhatsApp inquiries and brand trust'}
- Tone: ${tone || 'Sophisticated, warm, reassuring, and professional'}
- Language Style: ${language || 'English with natural Sylhet cultural touchpoints'}

Return ONLY a valid JSON object matching this structure:
{
  "campaignConcept": "string brief summary of marketing angle",
  "variations": [
    {
      "variationName": "e.g., Editorial Concierge / Practical Peace of Mind / Local & Visitor Care",
      "headline": "Refined 6-10 word headline for visual banner",
      "hook": "First 1-2 captivating sentences for social feed scroll-stopping",
      "bodyCopy": "Clear, well-structured body with clean bullet points (using • or ✓) emphasizing care and transparent pricing",
      "callToAction": "Specific call to action inviting WhatsApp or form inquiry",
      "hashtags": ["#AlloraSylhet", "#LifeMadeLighter", "...3-5 more relevant tags"],
      "recommendedGraphic": {
        "headline": "Banner headline text",
        "subhead": "Banner subhead text",
        "accentColor": "#B49A70",
        "bgColor": "#172C27",
        "textColor": "#F4F0E7",
        "badgeText": "Short badge text like 'Sylhet Concierge' or 'Personal Assistance'"
      }
    }
  ]
}
`;

    const response = await generateGeminiContentWithRetry(ai, {
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json'
      }
    });

    const rawText = (response.text || '').trim();
    if (!rawText) {
      throw new Error('Empty response received from Gemini model.');
    }

    const cleanedJson = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(cleanedJson);
    return res.json({ success: true, data: parsed });
  } catch (err) {
    console.error('Gemini generation error:', err);
    const status = err?.status && Number.isInteger(err.status) ? err.status : 500;
    const msg = String(err?.message || 'Unknown error');
    if (status === 400 || status === 403 || msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
      return res.status(status).json({
        error: 'The Gemini API key appears invalid or lacks permission. Please verify your API key in Settings > Secrets.'
      });
    }
    if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
      return res.status(429).json({
        error: 'Gemini API rate limit or quota exceeded. Please try again shortly or check your quota in Settings > Secrets.'
      });
    }
    return res.status(status >= 400 && status < 600 ? status : 500).json({
      error: 'Failed to generate campaign content: ' + msg
    });
  }
});

// ----------------- CAMPAIGNS CRUD & APPROVAL GATE (Priority 4) -----------------
app.get('/api/campaigns', requireAdmin, async (req, res) => {
  const campaigns = await getStoredCampaigns();
  return res.json({ success: true, campaigns, storage: firestoreStatus });
});

app.get('/api/campaigns/:id', requireAdmin, async (req, res) => {
  const campaigns = await getStoredCampaigns();
  const campaign = campaigns.find(c => c.id === req.params.id);
  if (!campaign) {
    return res.status(404).json({ error: 'Campaign not found' });
  }
  return res.json({ success: true, campaign });
});

app.post('/api/campaigns', requireAdmin, async (req, res) => {
  const newCampaign = {
    id: 'camp-' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
    title: req.body.title || 'Untitled Campaign',
    serviceCategory: req.body.serviceCategory || 'Personal Concierge',
    targetAudience: req.body.targetAudience || 'General Audience',
    goal: req.body.goal || 'General Awareness',
    aspectRatio: req.body.aspectRatio || '1:1',
    headline: req.body.headline || '',
    hook: req.body.hook || '',
    bodyCopy: req.body.bodyCopy || '',
    callToAction: req.body.callToAction || '',
    hashtags: req.body.hashtags || [],
    graphicData: req.body.graphicData || {
      headline: req.body.headline || 'Allora',
      subhead: 'Life, made lighter.',
      accentColor: '#B49A70',
      bgColor: '#172C27',
      textColor: '#F4F0E7',
      badgeText: 'Sylhet Concierge'
    },
    customGraphicImage: req.body.customGraphicImage || null,
    status: 'draft',
    approval: {
      approved: false,
      approvedAt: null,
      approvedBy: null
    },
    platforms: req.body.platforms || ['facebook', 'instagram'],
    scheduledFor: null,
    publishedAt: null,
    metaPublishResult: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  await persistCampaign(newCampaign);
  return res.status(201).json({ success: true, campaign: newCampaign });
});

// Priority 4: Update Campaign with AUTOMATIC APPROVAL INVALIDATION on Content Modification
app.put('/api/campaigns/:id', requireAdmin, async (req, res) => {
  const campaigns = await getStoredCampaigns();
  const index = campaigns.findIndex(c => c.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Campaign not found' });
  }

  const existing = campaigns[index];

  // If already published, prevent re-editing unless duplicated into a new campaign
  if (existing.status === 'published' && req.body.status !== 'published') {
    return res.status(400).json({
      error: 'Published campaigns cannot be modified. Please duplicate this campaign to create a new editable draft.'
    });
  }

  // Detect whether content or visual creatives have changed
  const contentFields = [
    'title', 'serviceCategory', 'targetAudience', 'goal', 'aspectRatio',
    'headline', 'hook', 'bodyCopy', 'callToAction', 'hashtags',
    'graphicData', 'customGraphicImage', 'platforms'
  ];

  let contentChanged = false;
  for (const field of contentFields) {
    if (req.body[field] !== undefined && JSON.stringify(req.body[field]) !== JSON.stringify(existing[field])) {
      contentChanged = true;
      break;
    }
  }

  // Priority 4 Enforcement: Invalidate approval if content was modified
  let status = existing.status;
  let approval = existing.approval;
  let scheduledFor = existing.scheduledFor;
  let approvalRevoked = false;

  if (contentChanged && (existing.approval?.approved || existing.status === 'approved' || existing.status === 'scheduled')) {
    status = 'draft';
    approval = {
      approved: false,
      approvedAt: null,
      approvedBy: null,
      revocationReason: 'Content was modified after previous approval. Re-approval is strictly required.'
    };
    scheduledFor = null;
    approvalRevoked = true;
  }

  const updated = {
    ...existing,
    ...req.body,
    id: existing.id,
    status,
    approval,
    scheduledFor,
    updatedAt: new Date().toISOString()
  };

  await persistCampaign(updated);

  return res.json({
    success: true,
    campaign: updated,
    approvalRevoked,
    message: approvalRevoked
      ? 'Campaign updated. Content changes detected: previous approval has been automatically invalidated and status reset to Draft.'
      : 'Campaign updated successfully.'
  });
});

// Explicit Approval Gate (Priority 4)
app.post('/api/campaigns/:id/approve', requireAdmin, async (req, res) => {
  const campaigns = await getStoredCampaigns();
  const index = campaigns.findIndex(c => c.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Campaign not found' });
  }

  const campaign = campaigns[index];
  if (campaign.status === 'published') {
    return res.status(400).json({ error: 'Campaign is already published.' });
  }

  campaign.status = 'approved';
  campaign.approval = {
    approved: true,
    approvedAt: new Date().toISOString(),
    approvedBy: req.adminSession.email
  };
  campaign.updatedAt = new Date().toISOString();

  await persistCampaign(campaign);

  return res.json({
    success: true,
    campaign,
    message: `Campaign approved by ${req.adminSession.email}. Ready for publishing or scheduling.`
  });
});

// Revoke Approval Gate
app.post('/api/campaigns/:id/revoke-approval', requireAdmin, async (req, res) => {
  const campaigns = await getStoredCampaigns();
  const index = campaigns.findIndex(c => c.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Campaign not found' });
  }

  const campaign = campaigns[index];
  if (campaign.status === 'published') {
    return res.status(400).json({ error: 'Cannot revoke approval for already published campaigns.' });
  }

  campaign.status = 'draft';
  campaign.approval = {
    approved: false,
    approvedAt: null,
    approvedBy: null,
    revocationReason: 'Manually revoked by administrator'
  };
  campaign.scheduledFor = null;
  campaign.updatedAt = new Date().toISOString();

  await persistCampaign(campaign);

  return res.json({ success: true, campaign, message: 'Approval revoked. Campaign returned to draft status.' });
});

// Delete campaign
app.delete('/api/campaigns/:id', requireAdmin, async (req, res) => {
  const campaigns = await getStoredCampaigns();
  const exists = campaigns.some(c => c.id === req.params.id);
  if (!exists) {
    return res.status(404).json({ error: 'Campaign not found' });
  }
  await removeStoredCampaign(req.params.id);
  return res.json({ success: true, message: 'Campaign deleted' });
});

// Schedule campaign (Priority 4: Strict approval check)
app.post('/api/campaigns/:id/schedule', requireAdmin, async (req, res) => {
  const { scheduledTime } = req.body;
  if (!scheduledTime) {
    return res.status(400).json({ error: 'Scheduled time is required.' });
  }

  const campaigns = await getStoredCampaigns();
  const index = campaigns.findIndex(c => c.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Campaign not found' });
  }

  const campaign = campaigns[index];
  // Strict Gate Check: Must be explicitly approved first!
  if (!campaign.approval?.approved || campaign.status !== 'approved') {
    return res.status(400).json({
      error: 'Approval required: You must explicitly review and approve this campaign before it can be scheduled for publication.'
    });
  }

  campaign.status = 'scheduled';
  campaign.scheduledFor = scheduledTime;
  campaign.updatedAt = new Date().toISOString();

  await persistCampaign(campaign);
  return res.json({ success: true, campaign });
});

// ----------------- CUSTOMER INQUIRIES (Public Submit + Admin Management) -----------------
const VALID_INQUIRY_STATUSES = ['new', 'in_review', 'confirmed', 'completed', 'archived'];

function clampString(val, maxLen) {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

app.post('/api/inquiries', async (req, res) => {
  try {
    const customerName = clampString(req.body?.customerName, 120);
    const whatsappNumber = clampString(req.body?.whatsappNumber, 40);
    const email = clampString(req.body?.email, 160);
    const serviceCategory = clampString(req.body?.serviceCategory, 100);
    const location = clampString(req.body?.location, 200);
    const preferredDate = clampString(req.body?.preferredDate, 60);
    const urgency = clampString(req.body?.urgency, 100);
    const taskDescription = clampString(req.body?.taskDescription, 3000);
    const additionalDetails = clampString(req.body?.additionalDetails, 2000);
    const businessName = clampString(req.body?.businessName, 120);
    const existingWebsite = clampString(req.body?.existingWebsite, 200);
    const websiteType = clampString(req.body?.websiteType, 200);
    const includeMaintenance = Boolean(req.body?.includeMaintenance);

    if (!customerName) {
      return res.status(400).json({ success: false, error: 'Customer name is required.' });
    }
    if (!whatsappNumber || whatsappNumber.length < 5) {
      return res.status(400).json({ success: false, error: 'A valid WhatsApp number is required.' });
    }
    if (!serviceCategory) {
      return res.status(400).json({ success: false, error: 'Service category is required.' });
    }
    if (!taskDescription) {
      return res.status(400).json({ success: false, error: 'Task description is required.' });
    }

    const nowIso = new Date().toISOString();
    const inquiry = {
      id: 'inq-' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
      customerName,
      whatsappNumber,
      email,
      serviceCategory,
      location,
      preferredDate,
      urgency: urgency || 'Standard',
      taskDescription,
      additionalDetails,
      businessName,
      existingWebsite,
      websiteType,
      includeMaintenance,
      status: 'new',
      adminNotes: '',
      createdAt: nowIso,
      updatedAt: nowIso
    };

    await persistInquiry(inquiry);
    return res.status(201).json({ success: true, inquiry });
  } catch (err) {
    console.error('[Inquiries] Submission error:', err);
    return res.status(500).json({ success: false, error: 'Failed to record inquiry. Please try again.' });
  }
});

app.get('/api/inquiries', requireAdmin, async (req, res) => {
  const inquiries = await getStoredInquiries();
  return res.json({ success: true, inquiries, storage: firestoreStatus });
});

async function handleUpdateInquiry(req, res) {
  const inquiries = await getStoredInquiries();
  const index = inquiries.findIndex(i => i.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ success: false, error: 'Inquiry not found' });
  }

  const existing = inquiries[index];
  const nextStatus = req.body?.status !== undefined ? String(req.body.status).trim() : existing.status;
  if (!VALID_INQUIRY_STATUSES.includes(nextStatus)) {
    return res.status(400).json({
      success: false,
      error: `Invalid inquiry status. Allowed values: ${VALID_INQUIRY_STATUSES.join(', ')}`
    });
  }

  const nextNotes = req.body?.adminNotes !== undefined
    ? clampString(req.body.adminNotes, 2000)
    : (existing.adminNotes || '');

  const updated = {
    ...existing,
    status: nextStatus,
    adminNotes: nextNotes,
    updatedAt: new Date().toISOString()
  };

  await persistInquiry(updated);
  return res.json({ success: true, inquiry: updated });
}

app.patch('/api/inquiries/:id', requireAdmin, handleUpdateInquiry);
app.put('/api/inquiries/:id', requireAdmin, handleUpdateInquiry);

app.delete('/api/inquiries/:id', requireAdmin, async (req, res) => {
  const inquiries = await getStoredInquiries();
  const exists = inquiries.some(i => i.id === req.params.id);
  if (!exists) {
    return res.status(404).json({ success: false, error: 'Inquiry not found' });
  }
  await removeStoredInquiry(req.params.id);
  return res.json({ success: true, message: 'Inquiry deleted' });
});

// ----------------- CUSTOMER REPUTATION, REVIEWS & RECENT WORK PORTFOLIO -----------------
const VALID_REVIEW_CATEGORIES = [
  'Local Assistance',
  'Errands & Deliveries',
  'Arranged Transport',
  'Website Design & Development',
  'Other Services',
  'Personal Concierge',
  'Business Solutions',
  'Digital Solutions'
];
const VALID_REVIEW_STATUSES = ['pending', 'approved', 'rejected', 'hidden'];

// Anti-spam rate limiting map (IP -> array of timestamps)
const reviewRateLimiter = new Map();
const REVIEW_RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_REVIEWS_PER_WINDOW = 5;

// Transient external review caches (never persisted publicly)
const googleReviewsCache = { fetchedAt: 0, data: null, ttlMs: 60 * 60 * 1000 }; // 1h
const trustpilotApiCache = { fetchedAt: 0, data: null, ttlMs: 24 * 60 * 60 * 1000 }; // 24h refresh

function normalizePhoneDigits(val) {
  return String(val || '').replace(/[^\d]/g, '');
}

async function findCompletedInquiryMatches(contactInfo, customerName) {
  const inquiries = await getStoredInquiries();
  const completedInquiries = inquiries.filter(i => i.status === 'completed');
  if (completedInquiries.length === 0) return [];

  const cleanContact = String(contactInfo || '').trim().toLowerCase();
  const contactDigits = normalizePhoneDigits(cleanContact);
  const cleanName = String(customerName || '').trim().toLowerCase();

  return completedInquiries.filter(inq => {
    const inqEmail = String(inq.email || '').trim().toLowerCase();
    const inqPhoneDigits = normalizePhoneDigits(inq.whatsappNumber);
    const inqName = String(inq.customerName || '').trim().toLowerCase();

    if (cleanContact && inqEmail && cleanContact === inqEmail) return true;
    if (contactDigits.length >= 8 && inqPhoneDigits.length >= 8) {
      const suffixA = contactDigits.slice(-10);
      const suffixB = inqPhoneDigits.slice(-10);
      if (suffixA === suffixB) return true;
    }
    if (cleanName && inqName && cleanName === inqName && !cleanContact) return false; // Require verifiable contact match for automated match
    return false;
  });
}

function buildPublicDisplayName(customerName, displayPermission, verifiedCustomer) {
  if (!displayPermission) {
    return verifiedCustomer ? 'Verified Customer' : 'Allora Customer';
  }
  const firstToken = String(customerName || '').trim().split(/\s+/)[0] || 'Allora Customer';
  return firstToken.slice(0, 60);
}

function sanitizeReviewForPublic(review) {
  const displayPermission = Boolean(review.displayPermission);
  const verifiedCustomer = Boolean(review.verifiedCustomer);
  const displayName = buildPublicDisplayName(
    review.displayName || review.customerName,
    displayPermission,
    verifiedCustomer
  );

  return {
    id: review.id,
    displayName,
    serviceCategory: review.serviceCategory,
    rating: Number(review.rating),
    reviewText: review.reviewText,
    verifiedCustomer,
    displayPermission,
    createdAt: review.createdAt
  };
}

function summarizeAlloraReviews(allReviews) {
  const approved = allReviews.filter(r => r.status === 'approved');
  const distribution = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let sum = 0;
  approved.forEach(r => {
    const rating = Math.min(5, Math.max(1, parseInt(r.rating, 10) || 5));
    distribution[rating] = (distribution[rating] || 0) + 1;
    sum += rating;
  });
  const totalApproved = approved.length;
  const averageRating = totalApproved > 0 ? Number((sum / totalApproved).toFixed(1)) : null;
  return { averageRating, totalApproved, distribution };
}

function isSafeExternalUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  const trimmed = urlStr.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch (_) {
    return false;
  }
}

async function fetchGoogleReviewsStatus(repConfig) {
  const clientId = (process.env.GOOGLE_GBP_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_GBP_CLIENT_SECRET || '').trim();
  const refreshToken = (process.env.GOOGLE_GBP_REFRESH_TOKEN || '').trim();
  const accountId = (process.env.GOOGLE_GBP_ACCOUNT_ID || '').trim();
  const locationId = (process.env.GOOGLE_GBP_LOCATION_ID || repConfig.googleLocationId || '').trim();
  const reviewUrl = isSafeExternalUrl(repConfig.googleReviewUrl) ? repConfig.googleReviewUrl.trim() : '';

  const hasOAuthCreds = Boolean(clientId && clientSecret && refreshToken && accountId && locationId);

  if (!hasOAuthCreds) {
    return {
      configured: Boolean(reviewUrl || locationId),
      apiActive: false,
      integrationStatus: reviewUrl ? 'link_only' : 'pending_setup',
      locationId: locationId || null,
      reviewUrl: reviewUrl || null,
      overallRating: null,
      totalReviewCount: null,
      recentReviews: []
    };
  }

  const now = Date.now();
  if (googleReviewsCache.data && now - googleReviewsCache.fetchedAt < googleReviewsCache.ttlMs) {
    return {
      ...googleReviewsCache.data,
      locationId,
      reviewUrl: reviewUrl || googleReviewsCache.data.reviewUrl || null
    };
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      })
    });
    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || 'Google OAuth token exchange failed');
    }

    const gbpUrl = `https://mybusiness.googleapis.com/v4/accounts/${encodeURIComponent(accountId)}/locations/${encodeURIComponent(locationId)}/reviews?pageSize=6`;
    const revRes = await fetch(gbpUrl, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    const revData = await revRes.json();
    if (!revRes.ok || revData.error) {
      throw new Error(revData.error?.message || `Google Business Profile API HTTP ${revRes.status}`);
    }

    const starMap = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
    const mapped = (Array.isArray(revData.reviews) ? revData.reviews : []).slice(0, 6).map(r => ({
      reviewId: r.reviewId || r.name || 'gbp',
      authorName: r.reviewer?.displayName || 'Google Reviewer',
      rating: starMap[r.starRating] || 5,
      comment: r.comment || '',
      createTime: r.createTime || r.updateTime || null
    }));

    const result = {
      configured: true,
      apiActive: true,
      integrationStatus: 'connected',
      locationId,
      reviewUrl: reviewUrl || null,
      overallRating: typeof revData.averageRating === 'number' ? Number(revData.averageRating.toFixed(1)) : null,
      totalReviewCount: typeof revData.totalReviewCount === 'number' ? revData.totalReviewCount : mapped.length,
      recentReviews: mapped
    };

    googleReviewsCache.fetchedAt = now;
    googleReviewsCache.data = result;
    return result;
  } catch (err) {
    console.warn('[Google Reviews API] Graceful fallback engaged:', err.message);
    return {
      configured: Boolean(reviewUrl || locationId),
      apiActive: false,
      integrationStatus: reviewUrl ? 'link_only' : 'pending_setup',
      locationId: locationId || null,
      reviewUrl: reviewUrl || null,
      overallRating: null,
      totalReviewCount: null,
      recentReviews: []
    };
  }
}

async function fetchTrustpilotStatus(repConfig) {
  const apiKey = (process.env.TRUSTPILOT_API_KEY || '').trim();
  const buId = (repConfig.trustpilotBusinessUnitId || process.env.TRUSTPILOT_BUSINESS_UNIT_ID || '').trim();
  const templateId = (repConfig.trustpilotTemplateId || '').trim();
  const profileUrl = isSafeExternalUrl(repConfig.trustpilotProfileUrl) ? repConfig.trustpilotProfileUrl.trim() : '';

  const baseState = {
    configured: Boolean(repConfig.trustpilotEnabled && ((buId && templateId) || profileUrl)),
    widgetConfigured: Boolean(repConfig.trustpilotEnabled && buId && templateId),
    profileUrl: profileUrl || null,
    businessUnitId: buId || null,
    templateId: templateId || null,
    widgetLocale: repConfig.trustpilotWidgetLocale || 'en-US',
    widgetHeight: repConfig.trustpilotWidgetHeight || '240px',
    widgetTheme: repConfig.trustpilotWidgetTheme || 'light',
    apiActive: false,
    trustScore: null,
    totalReviewCount: null,
    reviews: []
  };

  if (!apiKey || !buId) {
    return baseState;
  }

  const now = Date.now();
  if (trustpilotApiCache.data && now - trustpilotApiCache.fetchedAt < trustpilotApiCache.ttlMs) {
    return {
      ...baseState,
      ...trustpilotApiCache.data,
      configured: true
    };
  }

  try {
    const unitRes = await fetch(`https://api.trustpilot.com/v1/business-units/${encodeURIComponent(buId)}`, {
      headers: { apikey: apiKey }
    });
    const unitData = await unitRes.json();
    if (!unitRes.ok) {
      throw new Error(unitData.message || `Trustpilot API HTTP ${unitRes.status}`);
    }

    const revRes = await fetch(`https://api.trustpilot.com/v1/business-units/${encodeURIComponent(buId)}/reviews?perPage=6`, {
      headers: { apikey: apiKey }
    });
    const revData = await revRes.json().catch(() => ({}));

    const apiPayload = {
      apiActive: true,
      trustScore: typeof unitData.score?.trustScore === 'number' ? Number(unitData.score.trustScore.toFixed(1)) : null,
      totalReviewCount: typeof unitData.numberOfReviews?.total === 'number' ? unitData.numberOfReviews.total : null,
      reviews: (Array.isArray(revData.reviews) ? revData.reviews : []).slice(0, 6).map(r => ({
        id: r.id,
        consumerName: r.consumer?.displayName || 'Trustpilot Reviewer',
        stars: r.stars || 5,
        title: r.title || '',
        text: r.text || '',
        createdAt: r.createdAt || null
      }))
    };

    trustpilotApiCache.fetchedAt = now;
    trustpilotApiCache.data = apiPayload;
    return {
      ...baseState,
      ...apiPayload,
      configured: true
    };
  } catch (err) {
    console.warn('[Trustpilot API] Graceful fallback engaged:', err.message);
    return baseState;
  }
}

async function getOfficialBrandAssets() {
  const imgDir = path.join(__dirname, 'assets', 'images');
  const findFirst = (candidates) => candidates.find((name) => fs.existsSync(path.join(imgDir, name))) || null;

  const logoWebp = findFirst(['allora-logo.webp']);
  const logoFallback = findFirst(['allora-logo.png', 'allora-logo.jpg', 'allora-logo.jpeg']);
  const bannerWebp = findFirst(['allora-banner.webp']);
  const bannerMobileWebp = findFirst(['allora-banner-960w.webp']);
  const bannerFallback = findFirst(['allora-banner.jpg', 'allora-banner.jpeg', 'allora-banner.png']);

  const logoFile = logoWebp || logoFallback;
  const bannerFile = bannerWebp || bannerFallback;

  const probeSize = async (fileName) => {
    if (!fileName) return null;
    try {
      const { stdout } = await execFileAsync('identify', ['-format', '%w %h', path.join(imgDir, fileName)]);
      const [w, h] = stdout.trim().split(/\s+/).map(Number);
      if (w > 0 && h > 0) return { width: w, height: h };
    } catch (_) {}
    return null;
  };

  const [logoSize, bannerSize] = await Promise.all([probeSize(logoFile), probeSize(bannerFile)]);

  return {
    logo: {
      uploaded: Boolean(logoFile),
      webpUrl: logoWebp ? `/assets/images/${logoWebp}` : null,
      fallbackUrl: logoFallback ? `/assets/images/${logoFallback}` : '/assets/images/allora-logo-crest.webp',
      width: logoSize?.width || 120,
      height: logoSize?.height || 120
    },
    banner: {
      uploaded: Boolean(bannerFile),
      webpUrl: bannerWebp ? `/assets/images/${bannerWebp}` : null,
      mobileWebpUrl: bannerMobileWebp ? `/assets/images/${bannerMobileWebp}` : null,
      fallbackUrl: bannerFallback ? `/assets/images/${bannerFallback}` : null,
      width: bannerSize?.width || null,
      height: bannerSize?.height || null
    }
  };
}

// Public Brand Assets discovery (serves uploaded official Allora logo/banner metadata)
app.get('/api/brand-assets', async (req, res) => {
  try {
    const assets = await getOfficialBrandAssets();
    return res.json({ success: true, assets });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to inspect brand assets.' });
  }
});

// Admin POST /api/admin/brand-assets — optimizes uploaded official logo/banner while preserving proportions
app.post('/api/admin/brand-assets', requireAdmin, async (req, res) => {
  try {
    const assetType = String(req.body?.assetType || '').trim();
    const dataUrl = String(req.body?.dataUrl || '').trim();

    if (!['logo', 'banner'].includes(assetType)) {
      return res.status(400).json({ success: false, error: 'assetType must be "logo" or "banner".' });
    }

    const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
    if (!match) {
      return res.status(400).json({ success: false, error: 'Please upload a valid PNG, JPG, or WebP image.' });
    }

    const mimeSubtype = match[1].toLowerCase() === 'jpg' ? 'jpeg' : match[1].toLowerCase();
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 15 * 1024 * 1024) {
      return res.status(400).json({ success: false, error: 'Uploaded image exceeds 15 MB limit.' });
    }

    const imgDir = path.join(__dirname, 'assets', 'images');
    if (!fs.existsSync(imgDir)) fs.mkdirSync(imgDir, { recursive: true });

    const ext = mimeSubtype === 'jpeg' ? 'jpg' : mimeSubtype;
    const baseName = assetType === 'logo' ? 'allora-logo' : 'allora-banner';
    const rawTmp = path.join(imgDir, `.${baseName}.upload.${ext}`);
    fs.writeFileSync(rawTmp, buffer);

    try {
      const maxWidth = assetType === 'logo' ? 512 : 1920;
      const webpOut = path.join(imgDir, `${baseName}.webp`);
      const fallbackExt = mimeSubtype === 'png' ? 'png' : 'jpg';
      const fallbackOut = path.join(imgDir, `${baseName}.${fallbackExt}`);

      // Clean older fallback extensions for the same slot
      for (const oldExt of ['png', 'jpg', 'jpeg']) {
        const oldPath = path.join(imgDir, `${baseName}.${oldExt}`);
        if (oldPath !== fallbackOut && fs.existsSync(oldPath)) {
          fs.unlinkSync(oldPath);
        }
      }

      // Generate WebP preserving exact aspect ratio ('>' shrinks only if larger than maxWidth, zero cropping)
      await execFileAsync('convert', [
        rawTmp,
        '-strip',
        '-auto-orient',
        '-resize',
        `${maxWidth}x>`,
        '-quality',
        assetType === 'logo' ? '90' : '84',
        '-define',
        'webp:method=6',
        webpOut
      ]);

      if (assetType === 'banner') {
        await execFileAsync('convert', [
          rawTmp,
          '-strip',
          '-auto-orient',
          '-resize',
          '960x>',
          '-quality',
          '82',
          '-define',
          'webp:method=6',
          path.join(imgDir, 'allora-banner-960w.webp')
        ]);
      }

      // Optimize fallback PNG/JPEG preserving proportions & visual fidelity
      if (fallbackExt === 'png') {
        await execFileAsync('convert', [
          rawTmp,
          '-strip',
          '-auto-orient',
          '-resize',
          `${maxWidth}x>`,
          '-define',
          'png:compression-level=9',
          fallbackOut
        ]);
      } else {
        await execFileAsync('convert', [
          rawTmp,
          '-strip',
          '-auto-orient',
          '-resize',
          `${maxWidth}x>`,
          '-interlace',
          'Plane',
          '-sampling-factor',
          '4:2:0',
          '-quality',
          '84',
          fallbackOut
        ]);
      }
    } finally {
      if (fs.existsSync(rawTmp)) fs.unlinkSync(rawTmp);
    }

    const assets = await getOfficialBrandAssets();
    return res.json({
      success: true,
      message: `Official Allora ${assetType} uploaded and optimized cleanly while preserving proportions.`,
      assets
    });
  } catch (err) {
    console.error('[Brand Assets] Upload/optimize error:', err);
    return res.status(500).json({ success: false, error: 'Failed to optimize uploaded brand image: ' + err.message });
  }
});

// Public unified reputation summary (homepage preview + reviews page header)
app.get('/api/reputation/summary', async (req, res) => {
  try {
    const [allReviews, repConfig, brandAssets] = await Promise.all([
      getStoredReviews(),
      getStoredReputationConfig(),
      getOfficialBrandAssets()
    ]);

    const approved = allReviews.filter(r => r.status === 'approved');
    const summary = summarizeAlloraReviews(allReviews);
    const latestReviews = approved.slice(0, 3).map(sanitizeReviewForPublic);

    const [google, trustpilot] = await Promise.all([
      fetchGoogleReviewsStatus(repConfig),
      fetchTrustpilotStatus(repConfig)
    ]);

    return res.json({
      success: true,
      allora: {
        ...summary,
        latestReviews
      },
      google,
      trustpilot,
      brandAssets
    });
  } catch (err) {
    console.error('[Reputation] Summary error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load reputation summary.' });
  }
});

// Public GET /api/reviews — returns approved reviews ONLY, private fields stripped
app.get('/api/reviews', async (req, res) => {
  try {
    const allReviews = await getStoredReviews();
    const summary = summarizeAlloraReviews(allReviews);

    let approved = allReviews.filter(r => r.status === 'approved');

    const categoryFilter = req.query.category ? String(req.query.category).trim() : '';
    const ratingFilter = req.query.rating ? parseInt(String(req.query.rating), 10) : 0;
    const limitParam = req.query.limit ? parseInt(String(req.query.limit), 10) : 0;

    if (categoryFilter && categoryFilter !== 'all') {
      approved = approved.filter(r => r.serviceCategory === categoryFilter);
    }
    if (ratingFilter >= 1 && ratingFilter <= 5) {
      approved = approved.filter(r => Number(r.rating) === ratingFilter);
    }

    const sliced = limitParam > 0 ? approved.slice(0, limitParam) : approved;
    const sanitized = sliced.map(sanitizeReviewForPublic);

    return res.json({
      success: true,
      reviews: sanitized,
      summary
    });
  } catch (err) {
    console.error('[Reviews] Public read error:', err);
    return res.status(500).json({ success: false, error: 'Unable to load customer reviews.' });
  }
});

// Public POST /api/reviews — always persists with status: 'pending', verifiedCustomer: false
app.post('/api/reviews', async (req, res) => {
  try {
    // Honeypot anti-spam trap
    if (req.body?.websiteUrl && String(req.body.websiteUrl).trim() !== '') {
      return res.status(400).json({ success: false, error: 'Invalid submission.' });
    }

    // Rate limiting by IP
    const clientIp = req.ip || req.connection?.remoteAddress || 'unknown';
    const nowMs = Date.now();
    const ipTimestamps = (reviewRateLimiter.get(clientIp) || []).filter(ts => nowMs - ts < REVIEW_RATE_WINDOW_MS);
    if (ipTimestamps.length >= MAX_REVIEWS_PER_WINDOW) {
      return res.status(429).json({
        success: false,
        error: 'Too many review submissions from your network recently. Please wait a few minutes before submitting again.'
      });
    }

    const customerName = clampString(req.body?.customerName, 120);
    const serviceCategory = clampString(req.body?.serviceCategory, 100);
    const ratingNum = parseInt(req.body?.rating, 10);
    const reviewText = clampString(req.body?.reviewText, 2000);
    const rawContact = clampString(req.body?.contactInformation, 160);
    const contactInformation = rawContact || null;
    const displayPermission = req.body?.displayPermission !== undefined ? Boolean(req.body.displayPermission) : true;

    if (!customerName) {
      return res.status(400).json({ success: false, error: 'Customer name is required.' });
    }
    if (!serviceCategory || !VALID_REVIEW_CATEGORIES.includes(serviceCategory)) {
      return res.status(400).json({ success: false, error: 'Please select a valid Allora service category.' });
    }
    if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      return res.status(400).json({ success: false, error: 'Please provide a star rating between 1 and 5.' });
    }
    if (!reviewText || reviewText.length < 5) {
      return res.status(400).json({ success: false, error: 'Please write at least 5 characters of feedback.' });
    }

    // Duplicate spam check within 1 hour
    const existingReviews = await getStoredReviews();
    const oneHourAgo = nowMs - 60 * 60 * 1000;
    const normalizedText = reviewText.toLowerCase();
    const normalizedName = customerName.toLowerCase();
    const isDuplicate = existingReviews.some(r => {
      const rTime = new Date(r.createdAt || 0).getTime();
      return rTime > oneHourAgo
        && String(r.customerName || '').trim().toLowerCase() === normalizedName
        && String(r.reviewText || '').trim().toLowerCase() === normalizedText;
    });
    if (isDuplicate) {
      return res.status(409).json({
        success: false,
        error: 'A matching review was already submitted recently and is awaiting verification.'
      });
    }

    const matchedInquiries = await findCompletedInquiryMatches(contactInformation, customerName);
    const nowIso = new Date().toISOString();
    const reviewDoc = {
      id: 'rev-' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
      customerName,
      displayName: buildPublicDisplayName(customerName, displayPermission, false),
      serviceCategory,
      rating: ratingNum,
      reviewText,
      contactInformation,
      verifiedCustomer: false,
      hasMatchingCompletedRecord: matchedInquiries.length > 0,
      matchedInquiryId: matchedInquiries[0]?.id || null,
      displayPermission,
      status: 'pending',
      adminNotes: '',
      reviewedBy: null,
      approvedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    await persistReview(reviewDoc);
    ipTimestamps.push(nowMs);
    reviewRateLimiter.set(clientIp, ipTimestamps);

    return res.status(201).json({
      success: true,
      reviewId: reviewDoc.id,
      status: 'pending',
      message: 'Thank you for sharing your experience with Allora! Your review has been received and will be published after verification.'
    });
  } catch (err) {
    console.error('[Reviews] Submission error:', err);
    return res.status(500).json({ success: false, error: 'Failed to submit review. Please try again.' });
  }
});

// Admin GET /api/admin/reviews
app.get('/api/admin/reviews', requireAdmin, async (req, res) => {
  try {
    const reviews = await getStoredReviews();
    const counts = {
      total: reviews.length,
      pending: reviews.filter(r => r.status === 'pending').length,
      approved: reviews.filter(r => r.status === 'approved').length,
      rejected: reviews.filter(r => r.status === 'rejected').length,
      hidden: reviews.filter(r => r.status === 'hidden').length
    };
    return res.json({ success: true, reviews, counts, storage: firestoreStatus });
  } catch (err) {
    console.error('[Admin Reviews] Fetch error:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch customer reviews.' });
  }
});

// Admin PATCH /api/admin/reviews/:id (Moderate status + verified badge)
app.patch('/api/admin/reviews/:id', requireAdmin, async (req, res) => {
  try {
    const reviews = await getStoredReviews();
    const idx = reviews.findIndex(r => r.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Review not found' });
    }

    const existing = reviews[idx];
    const nextStatus = req.body?.status !== undefined ? String(req.body.status).trim() : existing.status;
    if (!VALID_REVIEW_STATUSES.includes(nextStatus)) {
      return res.status(400).json({
        success: false,
        error: `Invalid review status. Allowed: ${VALID_REVIEW_STATUSES.join(', ')}`
      });
    }

    const nextDisplayPermission = req.body?.displayPermission !== undefined
      ? Boolean(req.body.displayPermission)
      : Boolean(existing.displayPermission);

    let nextVerified = existing.verifiedCustomer;
    if (req.body?.verifiedCustomer !== undefined) {
      const requestedVerify = Boolean(req.body.verifiedCustomer);
      if (requestedVerify) {
        const matches = await findCompletedInquiryMatches(existing.contactInformation, existing.customerName);
        if (matches.length === 0 && !existing.hasMatchingCompletedRecord) {
          return res.status(400).json({
            success: false,
            error: 'Cannot assign Verified Customer badge: no matching completed service inquiry was found for this customer contact.'
          });
        }
        nextVerified = true;
      } else {
        nextVerified = false;
      }
    }

    const nextNotes = req.body?.adminNotes !== undefined
      ? clampString(req.body.adminNotes, 1000)
      : (existing.adminNotes || '');

    const nowIso = new Date().toISOString();
    const updated = {
      ...existing,
      status: nextStatus,
      verifiedCustomer: nextVerified,
      displayPermission: nextDisplayPermission,
      displayName: buildPublicDisplayName(existing.customerName, nextDisplayPermission, nextVerified),
      adminNotes: nextNotes,
      reviewedBy: req.adminSession.email,
      approvedAt: nextStatus === 'approved' ? (existing.approvedAt || nowIso) : existing.approvedAt,
      updatedAt: nowIso
    };

    await persistReview(updated);
    return res.json({ success: true, review: updated });
  } catch (err) {
    console.error('[Admin Reviews] Moderation error:', err);
    return res.status(500).json({ success: false, error: 'Failed to update review.' });
  }
});

// Admin DELETE /api/admin/reviews/:id
app.delete('/api/admin/reviews/:id', requireAdmin, async (req, res) => {
  const reviews = await getStoredReviews();
  const exists = reviews.some(r => r.id === req.params.id);
  if (!exists) {
    return res.status(404).json({ success: false, error: 'Review not found' });
  }
  await removeStoredReview(req.params.id);
  return res.json({ success: true, message: 'Review deleted.' });
});

// Public GET /api/recent-work
app.get('/api/recent-work', async (req, res) => {
  try {
    const items = await getStoredRecentWork();
    return res.json({ success: true, items: items.slice(0, 2) });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Unable to load recent work.' });
  }
});

// Admin GET & PUT /api/admin/recent-work
app.get('/api/admin/recent-work', requireAdmin, async (req, res) => {
  const items = await getStoredRecentWork();
  return res.json({ success: true, items });
});

app.put('/api/admin/recent-work/:id', requireAdmin, async (req, res) => {
  const workId = String(req.params.id || '').trim();
  if (!['job-01', 'job-02'].includes(workId)) {
    return res.status(400).json({ success: false, error: 'Invalid recent work ID. Must be job-01 or job-02.' });
  }

  const items = await getStoredRecentWork();
  const existing = items.find(w => w.id === workId) || {
    id: workId,
    jobNumber: workId === 'job-01' ? 'JOB 01' : 'JOB 02',
    location: 'Sylhet, Bangladesh',
    status: 'Completed'
  };

  const title = clampString(req.body?.title, 180);
  const category = clampString(req.body?.category, 100);
  const description = clampString(req.body?.description, 1200);
  const location = clampString(req.body?.location, 160) || 'Sylhet, Bangladesh';
  const status = clampString(req.body?.status, 40) || 'Completed';
  const rawImageUrl = clampString(req.body?.imageUrl, 500);
  const imageUrl = (rawImageUrl && (rawImageUrl.startsWith('https://') || rawImageUrl.startsWith('/') || rawImageUrl.startsWith('assets/')))
    ? rawImageUrl
    : '';

  if (!title || !category || !description) {
    return res.status(400).json({ success: false, error: 'Title, category, and description are required.' });
  }

  const updated = {
    id: workId,
    jobNumber: existing.jobNumber || (workId === 'job-01' ? 'JOB 01' : 'JOB 02'),
    title,
    category,
    description,
    location,
    status,
    imageUrl,
    updatedAt: new Date().toISOString()
  };

  await persistRecentWorkItem(updated);
  return res.json({ success: true, item: updated });
});

// Admin GET & POST /api/admin/reputation-config
app.get('/api/admin/reputation-config', requireAdmin, async (req, res) => {
  const config = await getStoredReputationConfig();
  return res.json({
    success: true,
    config,
    envStatus: {
      googleOAuthConfigured: Boolean(
        process.env.GOOGLE_GBP_CLIENT_ID &&
        process.env.GOOGLE_GBP_CLIENT_SECRET &&
        process.env.GOOGLE_GBP_REFRESH_TOKEN &&
        process.env.GOOGLE_GBP_ACCOUNT_ID &&
        (process.env.GOOGLE_GBP_LOCATION_ID || config.googleLocationId)
      ),
      trustpilotApiConfigured: Boolean(
        process.env.TRUSTPILOT_API_KEY &&
        (process.env.TRUSTPILOT_BUSINESS_UNIT_ID || config.trustpilotBusinessUnitId)
      )
    }
  });
});

app.post('/api/admin/reputation-config', requireAdmin, async (req, res) => {
  const current = await getStoredReputationConfig();
  const googleLocationId = clampString(req.body?.googleLocationId, 180);
  const rawGoogleUrl = clampString(req.body?.googleReviewUrl, 500);
  const rawTrustpilotUrl = clampString(req.body?.trustpilotProfileUrl, 500);
  const trustpilotBusinessUnitId = clampString(req.body?.trustpilotBusinessUnitId, 120);
  const trustpilotTemplateId = clampString(req.body?.trustpilotTemplateId, 120);
  const trustpilotWidgetLocale = clampString(req.body?.trustpilotWidgetLocale, 24) || 'en-US';
  const trustpilotWidgetHeight = clampString(req.body?.trustpilotWidgetHeight, 24) || '240px';
  const trustpilotWidgetTheme = ['light', 'dark'].includes(req.body?.trustpilotWidgetTheme)
    ? req.body.trustpilotWidgetTheme
    : 'light';
  const trustpilotEnabled = Boolean(req.body?.trustpilotEnabled);

  if (rawGoogleUrl && !isSafeExternalUrl(rawGoogleUrl)) {
    return res.status(400).json({ success: false, error: 'Google Review URL must start with https:// or http://' });
  }
  if (rawTrustpilotUrl && !isSafeExternalUrl(rawTrustpilotUrl)) {
    return res.status(400).json({ success: false, error: 'Trustpilot Profile URL must start with https:// or http://' });
  }

  const nextConfig = {
    ...current,
    googleLocationId,
    googleReviewUrl: rawGoogleUrl,
    trustpilotProfileUrl: rawTrustpilotUrl,
    trustpilotBusinessUnitId,
    trustpilotTemplateId,
    trustpilotWidgetLocale,
    trustpilotWidgetHeight,
    trustpilotWidgetTheme,
    trustpilotEnabled,
    updatedAt: new Date().toISOString()
  };

  // Clear transient external caches so updates reflect immediately
  googleReviewsCache.fetchedAt = 0;
  trustpilotApiCache.fetchedAt = 0;

  await persistReputationConfig(nextConfig);
  return res.json({ success: true, config: nextConfig, message: 'Reputation settings saved successfully.' });
});

// ----------------- SOCIAL ACCOUNTS / META CONFIG (Priority 3: v26.0) -----------------
app.get('/api/meta/settings', requireAdmin, (req, res) => {
  const settings = readJson(SETTINGS_FILE) || {};
  // Priority 1: Never expose plaintext token to frontend; return masked representation
  const token = settings.metaPageAccessToken || process.env.META_PAGE_ACCESS_TOKEN || '';
  const maskedToken = token ? `${token.substring(0, 6)}...${token.substring(token.length - 4)}` : '';

  return res.json({
    success: true,
    settings: {
      facebookPageId: settings.facebookPageId || process.env.META_PAGE_ID || '',
      instagramAccountId: settings.instagramAccountId || process.env.META_INSTAGRAM_ACCOUNT_ID || '',
      metaAppId: settings.metaAppId || process.env.META_APP_ID || '',
      hasToken: Boolean(token),
      maskedToken,
      metaConnected: settings.metaConnected || false,
      lastCheckedAt: settings.lastCheckedAt,
      pageName: settings.pageName || null,
      timezone: settings.timezone || 'Asia/Dhaka',
      graphApiVersion: META_GRAPH_VERSION,
      webhookConfig: {
        endpoint: '/webhooks/instagram',
        verifyTokenConfigured: Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN && process.env.META_WEBHOOK_VERIFY_TOKEN.trim()),
        appSecretConfigured: Boolean(process.env.META_APP_SECRET && process.env.META_APP_SECRET.trim())
      }
    }
  });
});

app.post('/api/meta/settings', requireAdmin, (req, res) => {
  const { facebookPageId, instagramAccountId, metaAppId, metaPageAccessToken } = req.body;
  const settings = readJson(SETTINGS_FILE) || {};

  if (facebookPageId !== undefined) settings.facebookPageId = facebookPageId.trim();
  if (instagramAccountId !== undefined) settings.instagramAccountId = instagramAccountId.trim();
  if (metaAppId !== undefined) settings.metaAppId = metaAppId.trim();
  if (metaPageAccessToken !== undefined && metaPageAccessToken.trim() !== '') {
    settings.metaPageAccessToken = metaPageAccessToken.trim();
  }

  writeJsonAtomic(SETTINGS_FILE, settings);
  return res.json({ success: true, message: 'Meta configuration updated successfully' });
});

// Real Meta Graph API validation (Priority 3: v26.0)
app.post('/api/meta/test-connection', requireAdmin, async (req, res) => {
  const settings = readJson(SETTINGS_FILE) || {};
  const token = settings.metaPageAccessToken || process.env.META_PAGE_ACCESS_TOKEN;
  const pageId = settings.facebookPageId || process.env.META_PAGE_ID;

  if (!token) {
    return res.status(400).json({
      success: false,
      connected: false,
      error: 'No Meta Page Access Token configured. Please configure your Meta Page Access Token in Social Accounts settings.'
    });
  }

  try {
    // Call Meta Graph API v26.0
    const targetUrl = pageId 
      ? `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(pageId)}?fields=id,name,category,link,verification_status&access_token=${encodeURIComponent(token)}`
      : `https://graph.facebook.com/${META_GRAPH_VERSION}/me?fields=id,name&access_token=${encodeURIComponent(token)}`;

    const response = await fetch(targetUrl);
    const data = await response.json();

    if (data.error) {
      settings.metaConnected = false;
      settings.lastCheckedAt = new Date().toISOString();
      writeJsonAtomic(SETTINGS_FILE, settings);

      return res.status(400).json({
        success: false,
        connected: false,
        error: `Meta Graph API Error [${data.error.code || 'ERR'}]: ${data.error.message}`,
        details: data.error
      });
    }

    // Success: Genuine token verification confirmed by Meta Graph API
    settings.metaConnected = true;
    settings.lastCheckedAt = new Date().toISOString();
    settings.pageName = data.name;
    writeJsonAtomic(SETTINGS_FILE, settings);

    return res.json({
      success: true,
      connected: true,
      graphApiVersion: META_GRAPH_VERSION,
      pageInfo: {
        id: data.id,
        name: data.name,
        category: data.category || 'Local Service',
        link: data.link || null
      },
      message: `Successfully verified connection to Meta Facebook Page "${data.name}" via Graph API ${META_GRAPH_VERSION}!`
    });
  } catch (err) {
    console.error('Meta connection verification error:', err);
    return res.status(500).json({
      success: false,
      connected: false,
      error: 'Network error communicating with Meta Graph API: ' + err.message
    });
  }
});

// Helper for polling Instagram container processing status (Priority 3 Requirement)
async function pollInstagramContainerStatus(containerId, token, maxRetries = 5, delayMs = 2000) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const statusUrl = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(containerId)}?fields=status_code,status&access_token=${encodeURIComponent(token)}`;
    const statusRes = await fetch(statusUrl);
    const statusData = await statusRes.json();

    if (statusData.error) {
      return { success: false, error: statusData.error.message };
    }

    const statusCode = statusData.status_code;
    if (statusCode === 'FINISHED') {
      return { success: true, statusData };
    }

    if (statusCode === 'ERROR') {
      return { success: false, error: `Media processing failed: ${statusData.status || 'Unknown processing error'}` };
    }

    if (statusCode === 'EXPIRED') {
      return { success: false, error: 'Media container expired before publication.' };
    }

    // Still in progress: wait and retry
    if (attempt < maxRetries) {
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }

  return { success: false, error: 'Media processing timed out. The container was not ready within the allotted time.' };
}

// ----------------- PUBLISH TO META (Priority 3 & 4) -----------------
app.post('/api/campaigns/:id/publish', requireAdmin, async (req, res) => {
  const campaignId = req.params.id;

  // Priority 4: Prevent duplicate in-flight publication clicks/retries
  if (activePublishingLocks.has(campaignId)) {
    return res.status(409).json({
      error: 'Publication in progress: Another publish request is currently being processed for this campaign. Please wait.'
    });
  }

  activePublishingLocks.add(campaignId);

  try {
    const campaigns = readJson(CAMPAIGNS_FILE) || [];
    const index = campaigns.findIndex(c => c.id === campaignId);
    if (index === -1) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    const campaign = campaigns[index];

    // Priority 4 — GATE CHECK 1: Must be explicitly approved on backend!
    if (!campaign.approval?.approved || campaign.status !== 'approved') {
      return res.status(400).json({
        error: 'Publication blocked: This campaign has not been approved. The administrator must explicitly review and approve the campaign before publishing.'
      });
    }

    // Priority 4 — GATE CHECK 2: Prevent duplicate double-publishing
    if (campaign.status === 'published') {
      return res.status(400).json({
        error: 'This campaign has already been published. To publish again, duplicate the campaign into a new draft.'
      });
    }

    const settings = readJson(SETTINGS_FILE) || {};
    const token = settings.metaPageAccessToken || process.env.META_PAGE_ACCESS_TOKEN;
    const pageId = settings.facebookPageId || process.env.META_PAGE_ID;
    const igId = settings.instagramAccountId || process.env.META_INSTAGRAM_ACCOUNT_ID;

    // Check token presence
    if (!token) {
      return res.status(400).json({
        error: 'Cannot publish: Meta Page Access Token is not configured. Please open "Social Accounts" in the admin dashboard to connect your Facebook Page / Instagram account with a valid Page Access Token.',
        requiresConfig: true
      });
    }

    // Prepare full caption
    const fullMessage = `${campaign.headline}\n\n${campaign.hook}\n\n${campaign.bodyCopy}\n\n👉 ${campaign.callToAction}\n\n${(campaign.hashtags || []).join(' ')}`;

    const results = {
      facebook: null,
      instagram: null,
      publishedAt: new Date().toISOString(),
      graphApiVersion: META_GRAPH_VERSION
    };

    let anySuccess = false;
    let publishErrors = [];

    // 1. Publish to Facebook Page (v26.0)
    if (campaign.platforms.includes('facebook')) {
      if (!pageId) {
        publishErrors.push('Facebook Page ID is missing in Social Accounts settings.');
      } else {
        try {
          const fbUrl = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(pageId)}/feed`;
          const fbParams = new URLSearchParams({
            message: fullMessage,
            access_token: token
          });

          const fbRes = await fetch(fbUrl, {
            method: 'POST',
            body: fbParams
          });
          const fbData = await fbRes.json();

          if (fbData.error) {
            publishErrors.push(`Facebook publish failed: ${fbData.error.message}`);
            results.facebook = { success: false, error: fbData.error.message };
          } else {
            anySuccess = true;
            results.facebook = {
              success: true,
              postId: fbData.id,
              url: `https://www.facebook.com/${fbData.id}`
            };
          }
        } catch (err) {
          publishErrors.push(`Facebook network error: ${err.message}`);
          results.facebook = { success: false, error: err.message };
        }
      }
    }

    // 2. Publish to Instagram Professional Account (v26.0 + Status Polling)
    if (campaign.platforms.includes('instagram')) {
      if (!igId) {
        publishErrors.push('Instagram Account ID is not configured in Social Accounts.');
      } else {
        const imageUrl = campaign.customGraphicImage && campaign.customGraphicImage.startsWith('http')
          ? campaign.customGraphicImage
          : null;

        if (!imageUrl) {
          publishErrors.push('Instagram publishing requires a publicly accessible HTTPS image URL asset.');
          results.instagram = {
            success: false,
            error: 'Instagram Feed requires a public HTTPS image URL asset.'
          };
        } else {
          try {
            // Step 1: Create media container
            const containerUrl = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(igId)}/media`;
            const cParams = new URLSearchParams({
              image_url: imageUrl,
              caption: fullMessage,
              access_token: token
            });
            const cRes = await fetch(containerUrl, { method: 'POST', body: cParams });
            const cData = await cRes.json();

            if (cData.error) {
              publishErrors.push(`Instagram container error: ${cData.error.message}`);
              results.instagram = { success: false, error: cData.error.message };
            } else {
              const creationId = cData.id;

              // Step 2 (Priority 3 Requirement): Poll container status until FINISHED
              const pollResult = await pollInstagramContainerStatus(creationId, token);

              if (!pollResult.success) {
                publishErrors.push(`Instagram container verification failed: ${pollResult.error}`);
                results.instagram = { success: false, error: pollResult.error };
              } else {
                // Step 3: Publish container
                const pubUrl = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(igId)}/media_publish`;
                const pParams = new URLSearchParams({
                  creation_id: creationId,
                  access_token: token
                });
                const pRes = await fetch(pubUrl, { method: 'POST', body: pParams });
                const pData = await pRes.json();

                if (pData.error) {
                  publishErrors.push(`Instagram publish error: ${pData.error.message}`);
                  results.instagram = { success: false, error: pData.error.message };
                } else {
                  anySuccess = true;
                  results.instagram = {
                    success: true,
                    mediaId: pData.id
                  };
                }
              }
            }
          } catch (err) {
            publishErrors.push(`Instagram network error: ${err.message}`);
            results.instagram = { success: false, error: err.message };
          }
        }
      }
    }

    // Update campaign state based on genuine Meta response
    if (anySuccess) {
      campaign.status = 'published';
      campaign.publishedAt = new Date().toISOString();
      campaign.metaPublishResult = results;
      await persistCampaign(campaign);

      return res.json({
        success: true,
        message: 'Campaign published successfully via Meta Graph API!',
        results
      });
    } else {
      campaign.metaPublishResult = results;
      await persistCampaign(campaign);

      return res.status(400).json({
        success: false,
        error: `Publishing failed: ${publishErrors.join(' | ')}`,
        results
      });
    }
  } finally {
    // Always release publishing lock
    activePublishingLocks.delete(campaignId);
  }
});

// ----------------- INSTAGRAM WEBHOOK INTEGRATION -----------------
// Cache of recently processed webhook event keys to prevent duplicate event processing
const processedWebhookEvents = new Map(); // eventKey -> timestamp
const WEBHOOK_EVENT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function recordAndCheckDuplicateEvent(eventKey) {
  const now = Date.now();
  // Periodically clean up expired event keys if the map exceeds 2,000 entries
  if (processedWebhookEvents.size > 2000) {
    for (const [key, timestamp] of processedWebhookEvents.entries()) {
      if (now - timestamp > WEBHOOK_EVENT_TTL_MS) {
        processedWebhookEvents.delete(key);
      }
    }
  }

  if (processedWebhookEvents.has(eventKey)) {
    return true; // Duplicate detected
  }

  processedWebhookEvents.set(eventKey, now);
  return false;
}

// 1. GET /webhooks/instagram — Meta Webhook Verification
app.get('/webhooks/instagram', (req, res) => {
  const mode = req.query['hub.mode'] || (req.query.hub && req.query.hub.mode);
  const token = req.query['hub.verify_token'] || (req.query.hub && req.query.hub.verify_token);
  const challenge = req.query['hub.challenge'] || (req.query.hub && req.query.hub.challenge);

  // Read server-side verification token (never hardcoded, never exposed)
  const configuredToken = (process.env.META_WEBHOOK_VERIFY_TOKEN || '').trim();

  // Validate required parameters exist
  if (!mode || !token || challenge === undefined) {
    console.warn('[Webhook] Verification rejected: Missing required verification parameters in query.');
    return res.status(403).send('Forbidden: Missing verification parameters');
  }

  // Reject if server verification token has not been configured
  if (!configuredToken) {
    console.warn('[Webhook] Verification rejected: META_WEBHOOK_VERIFY_TOKEN is not configured in server environment.');
    return res.status(403).send('Forbidden: Webhook verify token not configured');
  }

  // Confirm mode is 'subscribe' and token matches securely using timing-safe comparison
  const isValidMode = mode === 'subscribe';
  const isTokenMatch = timingSafeCompare(String(token).trim(), configuredToken);

  if (isValidMode && isTokenMatch) {
    console.log('[Webhook] Instagram webhook verification successful.');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.status(200).send(String(challenge));
  }

  console.warn('[Webhook] Instagram webhook verification rejected: mode or token mismatch.');
  return res.status(403).send('Forbidden: Verification failed');
});

// 2. POST /webhooks/instagram — Meta Event Notifications
app.post('/webhooks/instagram', (req, res) => {
  const signatureHeader = req.headers['x-hub-signature-256'];
  const appSecret = (process.env.META_APP_SECRET || '').trim();

  // Validate X-Hub-Signature-256 header exists and follows 'sha256=<hash>' format
  if (!signatureHeader || typeof signatureHeader !== 'string' || !signatureHeader.startsWith('sha256=')) {
    console.warn('[Webhook] Notification rejected: Missing or malformed X-Hub-Signature-256 header.');
    return res.status(401).json({ error: 'Unauthorized: Missing or malformed X-Hub-Signature-256 header' });
  }

  // Reject if META_APP_SECRET is not configured
  if (!appSecret) {
    console.warn('[Webhook] Notification rejected: META_APP_SECRET is not configured in server environment.');
    return res.status(401).json({ error: 'Unauthorized: META_APP_SECRET not configured' });
  }

  // Extract raw payload buffer for exact HMAC SHA-256 calculation
  let rawBodyBuffer;
  if (Buffer.isBuffer(req.body)) {
    rawBodyBuffer = req.body;
  } else if (Buffer.isBuffer(req.rawBody)) {
    rawBodyBuffer = req.rawBody;
  } else if (typeof req.body === 'string') {
    rawBodyBuffer = Buffer.from(req.body, 'utf8');
  } else if (req.body) {
    rawBodyBuffer = Buffer.from(JSON.stringify(req.body), 'utf8');
  } else {
    rawBodyBuffer = Buffer.alloc(0);
  }

  const receivedSignature = signatureHeader.slice(7); // Remove 'sha256='
  const expectedSignature = crypto
    .createHmac('sha256', appSecret)
    .update(rawBodyBuffer)
    .digest('hex');

  // Verify signature using timing-safe comparison
  if (!timingSafeCompare(expectedSignature, receivedSignature)) {
    console.warn('[Webhook] Notification rejected: X-Hub-Signature-256 signature mismatch.');
    return res.status(401).json({ error: 'Unauthorized: Signature mismatch' });
  }

  // Parse JSON payload safely
  let payload;
  try {
    if (Buffer.isBuffer(req.body)) {
      payload = JSON.parse(req.body.toString('utf8'));
    } else if (typeof req.body === 'object' && req.body !== null) {
      payload = req.body;
    } else {
      payload = JSON.parse(rawBodyBuffer.toString('utf8') || '{}');
    }
  } catch (parseErr) {
    console.warn('[Webhook] Notification rejected: Malformed JSON payload:', parseErr.message);
    return res.status(400).json({ error: 'Bad Request: Malformed JSON payload' });
  }

  if (!payload || typeof payload !== 'object') {
    return res.status(400).json({ error: 'Bad Request: Invalid payload structure' });
  }

  // Log useful event metadata without exposing any secrets, tokens, or PII
  const objectType = payload.object || 'unknown';
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  let duplicateCount = 0;
  let newEventsCount = 0;

  for (const entry of entries) {
    const entryId = entry.id || 'unknown';
    const entryTime = entry.time || Math.floor(Date.now() / 1000);

    if (Array.isArray(entry.changes)) {
      for (const change of entry.changes) {
        const field = change.field || 'unknown';
        const changeId = change.value?.id || change.value?.media_id || change.value?.comment_id || 'item';
        const eventKey = `${entryId}_${field}_${changeId}_${entryTime}`;

        if (recordAndCheckDuplicateEvent(eventKey)) {
          duplicateCount++;
        } else {
          newEventsCount++;
          console.log(`[Webhook] Event processed: object=${objectType}, entryId=${entryId}, field=${field}, time=${entryTime}`);
        }
      }
    } else if (Array.isArray(entry.messaging)) {
      for (const msg of entry.messaging) {
        const mid = msg.message?.mid || msg.timestamp || 'msg';
        const eventKey = `${entryId}_messaging_${mid}`;

        if (recordAndCheckDuplicateEvent(eventKey)) {
          duplicateCount++;
        } else {
          newEventsCount++;
          console.log(`[Webhook] Messaging event processed: object=${objectType}, entryId=${entryId}, timestamp=${msg.timestamp}`);
        }
      }
    } else {
      const eventKey = `${entryId}_${entryTime}`;
      if (recordAndCheckDuplicateEvent(eventKey)) {
        duplicateCount++;
      } else {
        newEventsCount++;
        console.log(`[Webhook] General event processed: object=${objectType}, entryId=${entryId}, time=${entryTime}`);
      }
    }
  }

  // Promptly return HTTP 200 OK to acknowledge receipt to Meta
  return res.status(200).json({
    success: true,
    object: objectType,
    processedEvents: newEventsCount,
    duplicateEvents: duplicateCount
  });
});

// 3. GET /webhooks/instagram/status — Webhook Health & Readiness Check
app.get('/webhooks/instagram/status', (req, res) => {
  const hasVerifyToken = Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN && process.env.META_WEBHOOK_VERIFY_TOKEN.trim());
  const hasAppSecret = Boolean(process.env.META_APP_SECRET && process.env.META_APP_SECRET.trim());

  return res.json({
    status: hasVerifyToken && hasAppSecret ? 'ready' : 'pending_configuration',
    endpoint: '/webhooks/instagram',
    supportedMethods: ['GET (Meta Verification)', 'POST (Event Notifications)'],
    metaGraphVersion: META_GRAPH_VERSION,
    configuration: {
      verifyTokenConfigured: hasVerifyToken,
      appSecretConfigured: hasAppSecret
    },
    message: hasVerifyToken && hasAppSecret
      ? 'Instagram webhook endpoint is active and configured to receive Meta events.'
      : 'Instagram webhook endpoint is active. Configure META_WEBHOOK_VERIFY_TOKEN and META_APP_SECRET in Google Cloud Run to complete live setup.'
  });
});

// Periodic background scheduler (checks every 60 seconds)
setInterval(() => {
  try {
    const campaigns = readJson(CAMPAIGNS_FILE) || [];
    const now = new Date();
    let hasChanges = false;

    campaigns.forEach(c => {
      if (c.status === 'scheduled' && c.scheduledFor) {
        const scheduledDate = new Date(c.scheduledFor);
        if (now >= scheduledDate && c.approval?.approved) {
          console.log(`[Scheduler] Campaign ${c.id} reached scheduled time ${c.scheduledFor}. Ready for execution.`);
        }
      }
    });

    if (hasChanges) {
      writeJsonAtomic(CAMPAIGNS_FILE, campaigns);
    }
  } catch (err) {
    console.error('Scheduler interval error:', err);
  }
}, 60000);

// ----------------- SECURE /admin ROUTE & WORKSPACE PROTECTION -----------------
async function serveAdminRoute(req, res) {
  const isProd = process.env.NODE_ENV === 'production';
  const session = await getActiveSessionAsync(req);
  if (session && session.isAdmin && isAuthorizedAdminEmail(session.email)) {
    // Authenticated administrator: serve full marketing workspace
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const adminPath = isProd && fs.existsSync(path.join(__dirname, 'dist', 'admin.html'))
      ? path.join(__dirname, 'dist', 'admin.html')
      : path.join(__dirname, 'admin.html');
    return res.sendFile(adminPath);
  }

  // Unauthenticated visitor: serve dedicated authentication page
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  const loginPath = isProd && fs.existsSync(path.join(__dirname, 'dist', 'admin-login.html'))
    ? path.join(__dirname, 'dist', 'admin-login.html')
    : path.join(__dirname, 'admin-login.html');
  return res.sendFile(loginPath);
}

app.get(['/admin', '/admin/'], serveAdminRoute);

// Protect direct access to admin.html as well (prevents bypassing /admin)
app.get('/admin.html', async (req, res) => {
  const isProd = process.env.NODE_ENV === 'production';
  const session = await getActiveSessionAsync(req);
  if (session && session.isAdmin && isAuthorizedAdminEmail(session.email)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const adminPath = isProd && fs.existsSync(path.join(__dirname, 'dist', 'admin.html'))
      ? path.join(__dirname, 'dist', 'admin.html')
      : path.join(__dirname, 'admin.html');
    return res.sendFile(adminPath);
  }
  return res.redirect('/admin');
});

// Dedicated Public /reviews Route (Dev + Production)
app.get(['/reviews', '/reviews/', '/reviews.html'], (req, res, next) => {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    req.url = '/reviews.html';
    return next();
  }
  const reviewsPath = fs.existsSync(path.join(__dirname, 'dist', 'reviews.html'))
    ? path.join(__dirname, 'dist', 'reviews.html')
    : path.join(__dirname, 'reviews.html');
  return res.sendFile(reviewsPath);
});

// Global process safety handlers
process.on('unhandledRejection', (reason) => {
  console.warn('[Server Warning] Unhandled Promise Rejection:', reason?.message || reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Server Error] Uncaught Exception:', err.message || err);
});

// ----------------- VITE INTEGRATION -----------------
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const httpServer = http.createServer(app);

  httpServer.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[Server Error] Port ${PORT} is already in use.`);
    } else {
      console.error('[Server Error]:', err.message);
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        host: HOST,
        port: PORT,
        allowedHosts: true,
        hmr: {
          server: httpServer
        },
        watch: process.env.DISABLE_HMR === 'true' ? null : {}
      },
      appType: 'spa'
    });

    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('/{*splat}', (req, res) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/webhooks/')) {
        return res.status(404).json({ error: 'Endpoint not found' });
      }
      return res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(`Allora Server running at http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Server Fatal Error]:', err?.stack || err);
  process.exit(1);
});
