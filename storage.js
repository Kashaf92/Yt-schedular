// Storage layer: Cloudflare R2 (S3 API) when configured, otherwise ./storage on disk.
const fs = require('fs');
const path = require('path');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = process.env;
const useR2 = !!(R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET);
const LOCAL_DIR = path.join(__dirname, '..', 'storage');

const s3 = useR2
  ? new S3Client({
      region: 'auto',
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
    })
  : null;

const localPath = (key) => path.join(LOCAL_DIR, key);

async function put(key, tmpFile, contentType) {
  try {
    if (useR2) {
      await s3.send(new PutObjectCommand({
        Bucket: R2_BUCKET, Key: key, Body: fs.createReadStream(tmpFile),
        ContentType: contentType, ContentLength: fs.statSync(tmpFile).size,
      }));
    } else {
      fs.mkdirSync(path.dirname(localPath(key)), { recursive: true });
      fs.copyFileSync(tmpFile, localPath(key));
    }
  } finally {
    fs.unlink(tmpFile, () => {});
  }
}

async function readStream(key) {
  if (useR2) return (await s3.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }))).Body;
  return fs.createReadStream(localPath(key));
}

// For browser playback: a temporary signed URL on R2, or null for local files.
async function signedUrl(key) {
  if (!useR2) return null;
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { expiresIn: 3600 });
}

async function remove(key) {
  try {
    if (useR2) await s3.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: key }));
    else fs.unlinkSync(localPath(key));
  } catch (e) { /* already gone */ }
}

module.exports = { put, readStream, signedUrl, remove, localPath, useR2 };
