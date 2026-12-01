import assert from "node:assert/strict";
import { S3Client } from "@aws-sdk/client-s3";
import { presignGetUrl, presignPutUrl } from "./presign.js";

const client = new S3Client({
  region: "ap-southeast-2",
  credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "example" },
});

const expires = (url: string) => new URL(url).searchParams.get("X-Amz-Expires");

async function main(): Promise<void> {
  assert.equal(expires(await presignGetUrl(client, "bucket", "key")), "3600");
  assert.equal(expires(await presignPutUrl(client, "bucket", "key", { contentType: "application/json" })), "3600");

  assert.equal(expires(await presignGetUrl(client, "bucket", "key", { expiresInSeconds: 60 })), "60");
  assert.equal(expires(await presignPutUrl(client, "bucket", "key", { expiresInSeconds: 60 })), "60");
}

await main();
