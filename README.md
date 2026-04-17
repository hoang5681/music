# Music Share Web

Web nghe nhac va quan tri upload rieng tu, luu tep tren Google Drive.

## Tinh nang

- Giao dien user nghe nhac tai `/`
- Khu admin dang nhap tai `ADMIN_PATH`
- Upload nhieu file am thanh, stream qua `/stream/:id`
- Ho tro 2 cach auth Google Drive:
  - OAuth user account: dung cho `My Drive`
  - Service Account: dung cho `Shared Drive`

## Cau hinh khuyen dung: OAuth cho My Drive

1. Tao hoac mo Google Cloud project.
2. Bat `Google Drive API`.
3. Cau hinh `OAuth consent screen`.
4. Tao credential loai `Web application`.
5. Them redirect URI:

```text
http://localhost:3000/hello-2026/google/callback
```

Neu `ADMIN_PATH` hoac `PORT` khac, doi URI cho dung.

6. Dien `.env`:

```env
PORT=3000
NODE_ENV=development
MAX_FILE_SIZE_MB=5120
SESSION_SECRET=thay-secret-moi
ADMIN_PATH=/hello-2026
ADMIN_USERNAME=admin
ADMIN_PASSWORD=admin123

GOOGLE_DRIVE_FOLDER_ID=your_folder_id
GOOGLE_OAUTH_CLIENT_ID=your_client_id
GOOGLE_OAUTH_CLIENT_SECRET=your_client_secret
GOOGLE_OAUTH_REDIRECT_URI=http://localhost:3000/hello-2026/google/callback
GOOGLE_OAUTH_TOKEN_FILE=./oauth-token.json
```

7. Chay app:

```bash
npm install
npm run dev
```

8. Dang nhap admin:

```text
http://localhost:3000/hello-2026/login
```

9. Bam `Ket noi Google Drive` trong dashboard admin.
10. Chon dung tai khoan Google dang so huu folder trong `My Drive`.
11. Sau khi cap quyen xong, app luu token vao `oauth-token.json`.

## Service Account cho Shared Drive

Neu ban van muon dung `Shared Drive`, app van ho tro:

- `GOOGLE_SERVICE_ACCOUNT_JSON`
- hoac `GOOGLE_SERVICE_ACCOUNT_KEY_FILE`

Luu y: Service Account thuong se khong upload duoc vao `My Drive` do khong co storage quota rieng.

## File local quan trong

- `oauth-client.json`: tuy chon, neu muon nap OAuth config tu file thay vi `.env`
- `oauth-token.json`: token luu sau lan cap quyen dau tien
- `service-account.json`: chi dung khi chay voi Service Account

## Deploy Render

Khai bao them cac env nay neu dung OAuth:

- `GOOGLE_DRIVE_FOLDER_ID`
- `GOOGLE_OAUTH_CLIENT_ID`
- `GOOGLE_OAUTH_CLIENT_SECRET`
- `GOOGLE_OAUTH_REDIRECT_URI`
- `GOOGLE_OAUTH_TOKEN_FILE`

Luu y: tren hosting khong co o dia persistent, `oauth-token.json` co the bi mat sau khi restart. Cach an toan la:

- dung disk persistent neu hosting co ho tro
- hoac copy noi dung token thanh env `GOOGLE_OAUTH_TOKEN_JSON`
- hoac cap quyen lai sau moi lan deploy neu day chi la moi truong test

## Luu y bao mat

- Khong commit `.env`, `oauth-client.json`, `oauth-token.json`, `service-account.json`
- Neu doi tai khoan Google, vao dashboard va bam `Ngat OAuth`, sau do `Ket noi Google Drive` lai
