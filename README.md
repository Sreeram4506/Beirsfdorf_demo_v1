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
- Reads PDF, Word, PowerPoint, Excel, OpenDocument, RTF and text files. Scans and old `.doc`, `.xls` and `.ppt` files are stored, but only their names are searchable.
- Uploading a file to the same path replaces the earlier version.

## Host on Vercel

`vercel.json` serves `public/` as static files and sends `/api` to `api/index.js`.
In the project's settings, turn on access to System Environment Variables, so the app knows its own address. Without it, every request is refused.

The app answers 503 until `MONGODB_URI` and `ACCESS_CODE` are set:

- `MONGODB_URI`: a hosted MongoDB, such as Atlas. Files and text are stored there, because Vercel keeps nothing on disk.
- `ACCESS_CODE`: at least 24 random characters. Everyone signs in with this one code, so the app cannot tell people apart. Changing it signs everyone out.
- `OPENAI_API_KEY`: optional. Use a separate key for the hosted copy.
- `APP_HOSTS`: only for a custom domain.

With a key set, each question sends OpenAI the conversation, the matching passages, and file and folder names.

## Test

    npm test
