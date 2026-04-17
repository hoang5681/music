const fs = require("fs");
const path = require("path");
const express = require("express");
const multer = require("multer");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const session = require("express-session");
const { google } = require("googleapis");
const mime = require("mime-types");
const { nanoid } = require("nanoid");
require("dotenv").config();

const app = express();

const PORT = Number(process.env.PORT || 3000);
const MAX_FILE_SIZE_MB = Number(process.env.MAX_FILE_SIZE_MB || 5120);
const MAX_FILE_SIZE = MAX_FILE_SIZE_MB * 1024 * 1024;
const MAX_FILES_PER_UPLOAD = Number(process.env.MAX_FILES_PER_UPLOAD || 20);
const TEMP_DIR = path.join(__dirname, "tmp");
const ADMIN_PATH = process.env.ADMIN_PATH || "/hello-2026";
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "doi-mat-khau-ngay";
const SESSION_SECRET = process.env.SESSION_SECRET || "music-share-secret";
const DRIVE_FOLDER_ID = String(process.env.GOOGLE_DRIVE_FOLDER_ID || "").trim();

const DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive"];
const DEFAULT_OAUTH_CLIENT_FILE = path.join(__dirname, "oauth-client.json");
const DEFAULT_OAUTH_TOKEN_FILE = path.join(__dirname, "oauth-token.json");
const OAUTH_TOKEN_FILE = path.resolve(process.env.GOOGLE_OAUTH_TOKEN_FILE || DEFAULT_OAUTH_TOKEN_FILE);
const ASSET_VERSION = String(Date.now());

fs.mkdirSync(TEMP_DIR, { recursive: true });

function parseJsonString(raw, label) {
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch (_error) {
    console.error(`${label} is not valid JSON.`);
    return null;
  }
}

function parseJsonFile(filePath, label) {
  if (!filePath) return null;

  try {
    const absolutePath = path.resolve(filePath);
    if (!fs.existsSync(absolutePath)) return null;
    const content = fs.readFileSync(absolutePath, "utf8");
    return JSON.parse(content);
  } catch (_error) {
    console.error(`Cannot read ${label}.`);
    return null;
  }
}

function parseServiceAccount() {
  const fromEnv = parseJsonString(process.env.GOOGLE_SERVICE_ACCOUNT_JSON, "GOOGLE_SERVICE_ACCOUNT_JSON");
  if (fromEnv) return fromEnv;

  const fromEnvFile = parseJsonFile(
    process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE || "",
    "GOOGLE_SERVICE_ACCOUNT_KEY_FILE"
  );
  if (fromEnvFile) return fromEnvFile;

  return parseJsonFile(path.join(__dirname, "service-account.json"), "service-account.json");
}

function normalizeOAuthClientConfig(raw) {
  const source = raw?.web || raw?.installed || raw;
  if (!source) return null;

  const clientId = String(process.env.GOOGLE_OAUTH_CLIENT_ID || source.client_id || "").trim();
  const clientSecret = String(process.env.GOOGLE_OAUTH_CLIENT_SECRET || source.client_secret || "").trim();
  const redirectUri = String(
    process.env.GOOGLE_OAUTH_REDIRECT_URI || source.redirect_uris?.[0] || ""
  ).trim();

  if (!clientId || !clientSecret || !redirectUri) {
    return null;
  }

  return {
    clientId,
    clientSecret,
    redirectUri
  };
}

function loadOAuthClientConfig() {
  if (
    process.env.GOOGLE_OAUTH_CLIENT_ID &&
    process.env.GOOGLE_OAUTH_CLIENT_SECRET &&
    process.env.GOOGLE_OAUTH_REDIRECT_URI
  ) {
    return normalizeOAuthClientConfig({});
  }

  const fromEnv = parseJsonString(process.env.GOOGLE_OAUTH_CLIENT_JSON, "GOOGLE_OAUTH_CLIENT_JSON");
  if (fromEnv) return normalizeOAuthClientConfig(fromEnv);

  const configuredFile = process.env.GOOGLE_OAUTH_CLIENT_FILE || DEFAULT_OAUTH_CLIENT_FILE;
  const fromFile = parseJsonFile(configuredFile, "GOOGLE_OAUTH_CLIENT_FILE");
  if (fromFile) return normalizeOAuthClientConfig(fromFile);

  return null;
}

function loadOAuthTokensFromFile() {
  if (!fs.existsSync(OAUTH_TOKEN_FILE)) return null;
  return parseJsonFile(OAUTH_TOKEN_FILE, "GOOGLE_OAUTH_TOKEN_FILE");
}

function loadStoredOAuthTokens() {
  const tokenJson = parseJsonString(process.env.GOOGLE_OAUTH_TOKEN_JSON, "GOOGLE_OAUTH_TOKEN_JSON");
  if (tokenJson) return tokenJson;

  const tokenFile = loadOAuthTokensFromFile();
  if (tokenFile) return tokenFile;

  if (process.env.GOOGLE_OAUTH_REFRESH_TOKEN) {
    return { refresh_token: String(process.env.GOOGLE_OAUTH_REFRESH_TOKEN).trim() };
  }

  return null;
}

function saveOAuthTokens(tokens) {
  if (!tokens || typeof tokens !== "object") return;

  const existingTokens = loadOAuthTokensFromFile() || {};
  const mergedTokens = {
    ...existingTokens,
    ...tokens
  };

  if (!mergedTokens.refresh_token && oauth2Client?.credentials?.refresh_token) {
    mergedTokens.refresh_token = oauth2Client.credentials.refresh_token;
  }

  if (!Object.keys(mergedTokens).length) return;

  try {
    fs.mkdirSync(path.dirname(OAUTH_TOKEN_FILE), { recursive: true });
    fs.writeFileSync(OAUTH_TOKEN_FILE, JSON.stringify(mergedTokens, null, 2));
  } catch (_error) {
    console.error("Cannot save oauth-token.json.");
  }
}

function clearSavedOAuthTokens() {
  try {
    if (fs.existsSync(OAUTH_TOKEN_FILE)) {
      fs.unlinkSync(OAUTH_TOKEN_FILE);
    }
  } catch (_error) {
    console.error("Cannot remove oauth-token.json.");
  }
}

const oauthClientConfig = loadOAuthClientConfig();
const serviceAccount = parseServiceAccount();

const oauth2Client = oauthClientConfig
  ? new google.auth.OAuth2(
      oauthClientConfig.clientId,
      oauthClientConfig.clientSecret,
      oauthClientConfig.redirectUri
    )
  : null;

if (oauth2Client) {
  const savedTokens = loadStoredOAuthTokens();
  if (savedTokens) {
    oauth2Client.setCredentials(savedTokens);
  }

  oauth2Client.on("tokens", (tokens) => {
    saveOAuthTokens(tokens);
  });
}

const serviceAccountAuth = serviceAccount
  ? new google.auth.GoogleAuth({
      credentials: serviceAccount,
      scopes: DRIVE_SCOPES
    })
  : null;

let driveClient = null;
let driveAuthMode = "none";
let driveFolderInfo = null;
let songs = [];

function bytesToMb(bytes) {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function computeStats(list) {
  const totalBytes = list.reduce((sum, song) => sum + song.bytes, 0);
  return {
    totalSongs: list.length,
    totalSizeMb: bytesToMb(totalBytes)
  };
}

function safeJson(input) {
  try {
    return JSON.parse(input);
  } catch (_error) {
    return {};
  }
}

function toSong(file) {
  const appProps = file.appProperties || {};
  const description = file.description ? safeJson(file.description) : {};

  return {
    id: appProps.shareId || description.shareId || nanoid(12),
    title: appProps.title || description.title || file.name || "Khong tieu de",
    originalName: appProps.originalName || description.originalName || file.name || "unknown",
    bytes: Number(file.size || 0),
    format: file.mimeType || "audio/mpeg",
    driveFileId: file.id,
    createdAt: new Date(file.createdTime || Date.now()).getTime()
  };
}

function isOAuthConfigured() {
  return !!oauth2Client && !!DRIVE_FOLDER_ID;
}

function hasOAuthRefreshToken() {
  return !!oauth2Client?.credentials?.refresh_token;
}

function canUseOAuth() {
  return isOAuthConfigured() && hasOAuthRefreshToken();
}

function canUseServiceAccount() {
  return !!serviceAccountAuth && !!DRIVE_FOLDER_ID;
}

function canUpload() {
  return !!driveClient && !!DRIVE_FOLDER_ID;
}

function getDriveModeLabel() {
  if (driveAuthMode === "oauth") return "OAuth My Drive";
  if (driveAuthMode === "service_account") return "Service Account Shared Drive";
  return "Chua san sang";
}

function getDriveSetupMessage() {
  if (!DRIVE_FOLDER_ID) {
    return "Thieu GOOGLE_DRIVE_FOLDER_ID.";
  }

  if (driveAuthMode === "oauth") {
    return "Dang ket noi Google Drive bang OAuth. Upload se vao My Drive cua tai khoan da cap quyen.";
  }

  if (driveAuthMode === "service_account") {
    return "Dang dung Service Account. Neu muon upload vao My Drive, hay ket noi Google Drive bang OAuth.";
  }

  if (isOAuthConfigured() && !hasOAuthRefreshToken()) {
    return "Da co cau hinh OAuth nhung chua cap quyen Google Drive. Bam Ket noi Google Drive de hoan tat.";
  }

  if (oauth2Client && !DRIVE_FOLDER_ID) {
    return "Da co cau hinh OAuth nhung chua co folder Google Drive.";
  }

  if (serviceAccountAuth) {
    return "Dang co Service Account nhung chua the khoi tao ket noi Google Drive.";
  }

  return "Chua cau hinh Google Drive. Hay them OAuth client ID, secret, redirect URI va folder ID.";
}

function getDriveErrorMessage(error) {
  const apiError = error?.response?.data?.error;
  const apiMessage = typeof apiError?.message === "string" ? apiError.message : "";
  const reason = Array.isArray(apiError?.errors) ? String(apiError.errors[0]?.reason || "") : "";
  const fallbackMessage = error?.message || "Loi Google Drive.";

  if (
    reason === "storageQuotaExceeded" ||
    apiMessage.includes("Service Accounts do not have storage quota")
  ) {
    return "Service Account khong co quota de ghi vao My Drive. Hay dung OAuth neu muon upload vao My Drive.";
  }

  if (
    reason === "invalid_grant" ||
    apiMessage.includes("invalid_grant") ||
    fallbackMessage.includes("invalid_grant")
  ) {
    return "Google OAuth token da het hieu luc. Vao trang admin va bam Ket noi Google Drive lai.";
  }

  if (reason === "insufficientFilePermissions" || reason === "forbidden") {
    return "Tai khoan Google hien tai chua co quyen voi folder nay. Kiem tra lai folder hoac tai khoan da cap quyen.";
  }

  if (reason === "notFound") {
    return "Khong tim thay folder Google Drive da cau hinh. Kiem tra lai GOOGLE_DRIVE_FOLDER_ID.";
  }

  return apiMessage || fallbackMessage || "Loi Google Drive.";
}

function setAdminNotice(req, type, text) {
  req.session.adminNotice = { type, text };
}

function consumeAdminNotice(req) {
  const notice = req.session.adminNotice || null;
  delete req.session.adminNotice;
  return notice;
}

function buildDriveStatus() {
  return {
    mode: driveAuthMode,
    modeLabel: getDriveModeLabel(),
    canUpload: canUpload(),
    folderId: DRIVE_FOLDER_ID,
    folderName: driveFolderInfo?.name || "",
    hasOAuthConfig: isOAuthConfigured(),
    oauthConnected: canUseOAuth(),
    hasServiceAccount: !!serviceAccountAuth,
    usingOAuth: driveAuthMode === "oauth",
    usingServiceAccount: driveAuthMode === "service_account",
    message: getDriveSetupMessage(),
    connectUrl: `${ADMIN_PATH}/google/connect`,
    disconnectUrl: `${ADMIN_PATH}/google/disconnect`
  };
}

async function loadSongsFromDrive() {
  if (!driveClient) return;

  try {
    const allFiles = [];
    let pageToken;

    do {
      const response = await driveClient.files.list({
        q: `'${DRIVE_FOLDER_ID}' in parents and trashed=false`,
        fields:
          "nextPageToken, files(id, name, mimeType, createdTime, size, description, appProperties)",
        pageSize: 1000,
        orderBy: "createdTime desc",
        pageToken,
        includeItemsFromAllDrives: true,
        supportsAllDrives: true
      });

      allFiles.push(...(response.data.files || []));
      pageToken = response.data.nextPageToken || undefined;
    } while (pageToken);

    songs = allFiles
      .filter((file) => String(file.mimeType || "").startsWith("audio/"))
      .map(toSong);
  } catch (error) {
    console.error("Cannot load songs from Google Drive:", error.stack || error.message);
  }
}

async function loadDriveFolderInfo() {
  if (!driveClient || !DRIVE_FOLDER_ID) {
    driveFolderInfo = null;
    return;
  }

  try {
    const response = await driveClient.files.get({
      fileId: DRIVE_FOLDER_ID,
      fields: "id,name,mimeType,driveId",
      supportsAllDrives: true
    });

    driveFolderInfo = response.data || null;

    if (driveAuthMode === "service_account" && !driveFolderInfo?.driveId) {
      console.warn(
        "Current folder is not inside a Shared Drive. Service Account uploads to My Drive usually fail with quota errors."
      );
    }
  } catch (error) {
    driveFolderInfo = null;
    console.error("Cannot read Google Drive folder info:", error.stack || error.message);
  }
}

async function refreshDriveState() {
  if (canUseOAuth()) {
    driveClient = google.drive({ version: "v3", auth: oauth2Client });
    driveAuthMode = "oauth";
  } else if (canUseServiceAccount()) {
    driveClient = google.drive({ version: "v3", auth: serviceAccountAuth });
    driveAuthMode = "service_account";
  } else {
    driveClient = null;
    driveAuthMode = "none";
    driveFolderInfo = null;
    songs = [];
    return;
  }

  await loadDriveFolderInfo();
  await loadSongsFromDrive();
}

function requireAdmin(req, res, next) {
  if (req.session?.isAdmin) {
    next();
    return;
  }

  res.redirect(`${ADMIN_PATH}/login`);
}

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
app.use(
  session({
    name: "music_share_sid",
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 7 * 24 * 60 * 60 * 1000,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production"
    }
  })
);

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200
});
app.use(limiter);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 12,
  message: "Ban thu dang nhap qua nhieu lan. Vui long thu lai sau."
});

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, TEMP_DIR),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^\w.\-]/g, "_");
    cb(null, `${Date.now()}-${safeName}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype.startsWith("audio/")) {
      cb(new Error("Chi cho phep tep am thanh."));
      return;
    }

    cb(null, true);
  }
});

app.get("/", (_req, res) => {
  const sorted = [...songs].sort((a, b) => b.createdAt - a.createdAt);
  res.render("index", {
    songs: sorted,
    stats: computeStats(sorted),
    adminPath: ADMIN_PATH,
    assetVersion: ASSET_VERSION
  });
});

app.get(`${ADMIN_PATH}/login`, (_req, res) => {
  res.render("admin-login", {
    adminPath: ADMIN_PATH,
    error: ""
  });
});

app.post(`${ADMIN_PATH}/login`, loginLimiter, (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "").trim();

  if (username === ADMIN_USERNAME && password === ADMIN_PASSWORD) {
    req.session.isAdmin = true;
    res.redirect(ADMIN_PATH);
    return;
  }

  res.status(401).render("admin-login", {
    adminPath: ADMIN_PATH,
    error: "Sai tai khoan hoac mat khau."
  });
});

app.post(`${ADMIN_PATH}/logout`, requireAdmin, (req, res) => {
  req.session.destroy(() => {
    res.redirect(`${ADMIN_PATH}/login`);
  });
});

app.get(`${ADMIN_PATH}/google/connect`, requireAdmin, (req, res) => {
  if (!isOAuthConfigured()) {
    setAdminNotice(req, "error", "Thieu cau hinh OAuth. Hay them client ID, client secret, redirect URI va folder ID.");
    res.redirect(ADMIN_PATH);
    return;
  }

  const state = nanoid(24);
  req.session.googleOAuthState = state;

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    include_granted_scopes: true,
    prompt: "consent select_account",
    scope: DRIVE_SCOPES,
    state
  });

  res.redirect(authUrl);
});

app.get(`${ADMIN_PATH}/google/callback`, requireAdmin, async (req, res) => {
  if (!oauth2Client) {
    setAdminNotice(req, "error", "OAuth client chua duoc cau hinh.");
    res.redirect(ADMIN_PATH);
    return;
  }

  const code = String(req.query.code || "").trim();
  const state = String(req.query.state || "").trim();

  if (!code) {
    setAdminNotice(req, "error", "Google khong tra ve ma xac thuc.");
    res.redirect(ADMIN_PATH);
    return;
  }

  if (!req.session.googleOAuthState || req.session.googleOAuthState !== state) {
    setAdminNotice(req, "error", "OAuth state khong hop le. Hay thu ket noi Google Drive lai.");
    res.redirect(ADMIN_PATH);
    return;
  }

  delete req.session.googleOAuthState;

  try {
    const { tokens } = await oauth2Client.getToken(code);
    const mergedTokens = {
      ...(loadStoredOAuthTokens() || {}),
      ...tokens
    };

    oauth2Client.setCredentials(mergedTokens);
    saveOAuthTokens(mergedTokens);
    await refreshDriveState();

    setAdminNotice(
      req,
      "success",
      "Da ket noi Google Drive thanh cong. Upload moi se vao My Drive cua tai khoan Google vua cap quyen."
    );
  } catch (error) {
    console.error("Google OAuth callback error:", error.stack || error.message);
    setAdminNotice(req, "error", getDriveErrorMessage(error));
  }

  res.redirect(ADMIN_PATH);
});

app.post(`${ADMIN_PATH}/google/disconnect`, requireAdmin, async (req, res) => {
  clearSavedOAuthTokens();

  if (oauth2Client) {
    oauth2Client.setCredentials({});
  }

  await refreshDriveState();
  setAdminNotice(req, "success", "Da ngat ket noi Google OAuth.");
  res.redirect(ADMIN_PATH);
});

app.get(ADMIN_PATH, requireAdmin, (req, res) => {
  const sorted = [...songs].sort((a, b) => b.createdAt - a.createdAt);

  res.render("admin-dashboard", {
    songs: sorted,
    stats: computeStats(sorted),
    maxSizeMb: MAX_FILE_SIZE_MB,
    canUpload: canUpload(),
    adminPath: ADMIN_PATH,
    driveStatus: buildDriveStatus(),
    adminNotice: consumeAdminNotice(req),
    assetVersion: ASSET_VERSION
  });
});

app.post(`${ADMIN_PATH}/upload`, requireAdmin, upload.array("music", MAX_FILES_PER_UPLOAD), async (req, res) => {
  if (!canUpload() || !driveClient) {
    res.status(500).json({
      ok: false,
      message: isOAuthConfigured()
        ? "Chua ket noi Google Drive. Vao trang admin va bam Ket noi Google Drive."
        : "Chua cau hinh Google Drive."
    });
    return;
  }

  if (!req.files || !req.files.length) {
    res.status(400).json({
      ok: false,
      message: "Ban chua chon tep nhac."
    });
    return;
  }

  const titleRaw = String(req.body.title || "").trim();
  const files = req.files;

  try {
    const uploadedItems = [];

    for (const [index, file] of files.entries()) {
      const shareId = nanoid(12);
      const fileTitle =
        titleRaw && files.length === 1
          ? titleRaw
          : titleRaw && files.length > 1
            ? `${titleRaw} #${index + 1}`
            : path.parse(file.originalname).name;

      const uploadResult = await driveClient.files.create({
        requestBody: {
          name: file.originalname,
          parents: [DRIVE_FOLDER_ID],
          mimeType: file.mimetype,
          description: JSON.stringify({
            shareId,
            title: fileTitle,
            originalName: file.originalname
          }),
          appProperties: {
            shareId,
            title: fileTitle,
            originalName: file.originalname
          }
        },
        media: {
          mimeType: file.mimetype || mime.lookup(file.originalname) || "audio/mpeg",
          body: fs.createReadStream(file.path)
        },
        fields: "id,name,mimeType,createdTime,size",
        supportsAllDrives: true
      });

      const driveFile = uploadResult.data;

      if (driveFile?.id) {
        try {
          await driveClient.permissions.create({
            fileId: driveFile.id,
            requestBody: { role: "reader", type: "anyone" },
            supportsAllDrives: true
          });
        } catch (permissionError) {
          // The app streams files through its own backend, so public Drive sharing
          // is optional. Keep the upload successful and log the permission issue.
          console.warn(
            "Cannot set public Drive permission for uploaded file:",
            permissionError?.response?.data || permissionError?.message || permissionError
          );
        }
      }

      uploadedItems.push({
        id: shareId,
        title: fileTitle,
        originalName: file.originalname,
        bytes: Number(driveFile.size || file.size || 0),
        format: driveFile.mimeType || file.mimetype || "audio/mpeg",
        driveFileId: driveFile.id,
        createdAt: new Date(driveFile.createdTime || Date.now()).getTime()
      });
    }

    songs.unshift(...uploadedItems);

    res.json({
      ok: true,
      message: `Tai len thanh cong ${uploadedItems.length} bai nhac!`,
      uploadedCount: uploadedItems.length,
      songs: uploadedItems,
      shareUrls: uploadedItems.map((item) => `${req.protocol}://${req.get("host")}/song/${item.id}`)
    });
  } catch (error) {
    console.error("Google Drive upload error:", error.stack || error.message);
    const statusCode = Number(error?.response?.status || 500);

    res.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
      ok: false,
      message: getDriveErrorMessage(error)
    });
  } finally {
    for (const file of files) {
      fs.unlink(file.path, () => {});
    }
  }
});

app.get("/stream/:id", async (req, res) => {
  const song = songs.find((entry) => entry.id === req.params.id);
  if (!song || !song.driveFileId || !driveClient) {
    res.status(404).send("Khong tim thay tep nhac.");
    return;
  }

  try {
    const metadata = await driveClient.files.get({
      fileId: song.driveFileId,
      fields: "size,mimeType",
      supportsAllDrives: true
    });

    const totalSize = Number(metadata.data.size || song.bytes || 0);
    const mimeType = metadata.data.mimeType || "audio/mpeg";
    const range = req.headers.range;

    if (range && totalSize > 0) {
      const start = Number(range.replace(/\D/g, ""));
      const end = Math.min(start + 1024 * 1024 - 1, totalSize - 1);

      const response = await driveClient.files.get(
        { fileId: song.driveFileId, alt: "media", supportsAllDrives: true },
        { responseType: "stream", headers: { Range: `bytes=${start}-${end}` } }
      );

      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${totalSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": end - start + 1,
        "Content-Type": mimeType
      });
      response.data.pipe(res);
      return;
    }

    const response = await driveClient.files.get(
      { fileId: song.driveFileId, alt: "media", supportsAllDrives: true },
      { responseType: "stream" }
    );

    res.setHeader("Content-Type", mimeType);
    if (totalSize > 0) {
      res.setHeader("Content-Length", totalSize);
      res.setHeader("Accept-Ranges", "bytes");
    }

    response.data.pipe(res);
  } catch (error) {
    console.error("Google Drive stream error:", error.stack || error.message);
    res.status(500).send("Khong the phat nhac luc nay.");
  }
});

app.get("/song/:id", (req, res) => {
  const song = songs.find((entry) => entry.id === req.params.id);
  if (!song) {
    res.status(404).send("Khong tim thay bai nhac.");
    return;
  }

  res.render("song", {
    song,
    assetVersion: ASSET_VERSION
  });
});

app.use((err, _req, res, _next) => {
  console.error("Middleware error handler:", err && (err.stack || err.message || err));

  if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
    res.status(400).json({
      ok: false,
      message: `Tep qua lon. Toi da ${MAX_FILE_SIZE_MB}MB moi lan tai.`
    });
    return;
  }

  if (err instanceof multer.MulterError && err.code === "LIMIT_UNEXPECTED_FILE") {
    res.status(400).json({
      ok: false,
      message: `Ban chi co the tai toi da ${MAX_FILES_PER_UPLOAD} bai trong mot lan.`
    });
    return;
  }

  res.status(400).json({
    ok: false,
    message: err.message || "Loi khong xac dinh."
  });
});

async function startServer() {
  await refreshDriveState();

  app.listen(PORT, () => {
    console.log(`Music Share running at http://localhost:${PORT}`);
    console.log(`Admin panel: ${ADMIN_PATH}/login`);
    console.log(`Drive mode: ${getDriveModeLabel()}`);
  });
}

startServer();
