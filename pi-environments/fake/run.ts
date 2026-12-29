import process from "node:process";
import { fakeService } from "./service.ts";

const fake = await fakeService({
	port: Number(process.env.FAKE_PORT) || 8911,
	key: process.env.FAKE_KEY || "fake-key",
	life: Number(process.env.FAKE_LIFE) || 900,
});
console.log(`fake service on ${fake.url}; token: POST /token with x-api-key; switches: POST /_switch`);
