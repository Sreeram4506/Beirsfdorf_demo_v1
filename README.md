# Repoans

Ask questions about clinical files and check each answer against its source.
Upload folders, browse them, and read the cited passage beside the answer.

## Start

Needs Node 24 or later.

    npm install
    npm start

Open http://localhost:4180. The first start downloads MongoDB (about 85 MB).

`sample-files.zip` holds fictional files to try.

## Settings

Copy `.env.example` to `.env`.

- `OPENAI_API_KEY` turns on written answers in Ask. Without it, Ask shows matching passages.
- `OPENAI_BASE_URL` and `OPENAI_MODEL` point the app at a local model instead, such as Ollama.
- `MONGODB_URI` uses MongoDB Atlas or your own server. Without it, data is kept in `data/mongodb`.

## Limits

- `npm start` has no sign-in and answers on this computer only. Do not expose it to a network.
- One file can be up to 300 MB locally and 100 MB when hosted.
- Reads PDF, Word, PowerPoint, Excel, OpenDocument, RTF and text files directly.
- With `OPENAI_API_KEY`, also reads PNG, JPG, WebP and GIF pictures, and PDF pages with little or no text of their own. A picture of each such page is sent to OpenAI. Without the key, only their names are searchable.
- Text read from a scan can contain mistakes, so it is marked in the app. Check numbers against the original.
- Pictures inside Word, PowerPoint and Excel files, TIFF files, and old `.doc`, `.xls` and `.ppt` files are stored but not read.
- Uploading a file to the same path replaces the earlier version.

## Host on Render

`render.yaml` sets up a free web service that runs `npm run start:render`. The server always asks for the access code and keeps nothing on disk.

1. Push the branch to GitHub.
2. In Render, choose **New > Blueprint**, pick the repo and the branch, and enter:
   - `MONGODB_URI`: a hosted MongoDB, such as Atlas. Allow Render's outbound addresses (**Connect > Outbound**) in Atlas.
   - `OPENAI_API_KEY`: for written answers, pictures and scans.
3. Render creates `ACCESS_CODE`. Copy it from **Environment** to sign in, and share it privately. For a demo you can replace it with a code of 4 or more characters. Use a long one before adding real files.

After 10 wrong codes in 15 minutes, nobody can sign in until the 15 minutes pass. People already signed in are not affected.

Later pushes do not deploy by themselves. Choose **Manual Deploy** in Render.

On the free plan the app sleeps after 15 minutes without visitors, and the next visit takes about a minute. To fit its 512 MB of memory, each file or ZIP can be up to 10 MB, a ZIP can unpack to 25 MB, and only a few small files are open at once. The limits are in `server/render.js`.

For a custom domain, set `APP_HOSTS` to its name.

## Host on Vercel

`vercel.json` serves `public/` as static files and sends `/api` to `api/index.js`.
In the project's settings, turn on access to System Environment Variables, so the app knows its own address. Without it, every request is refused.

The app answers 503 until `MONGODB_URI` and `ACCESS_CODE` are set:

- `MONGODB_URI`: a hosted MongoDB, such as Atlas. Files and text are stored there, because Vercel keeps nothing on disk.
- `ACCESS_CODE`: at least 24 random characters. Everyone signs in with this one code, so the app cannot tell people apart. Changing it signs everyone out.
- `OPENAI_API_KEY`: optional. Use a separate key for the hosted copy.
- `APP_HOSTS`: only for a custom domain.

With a key set, each question sends OpenAI the conversation, the matching passages, and file and folder names. Uploading sends it pictures and scanned pages.

## Test

    npm test

## Private version

[deploy/README.md](deploy/README.md) covers the version for a company's own server: Microsoft sign-in, files read from SharePoint, and self-hosted models instead of OpenAI.
