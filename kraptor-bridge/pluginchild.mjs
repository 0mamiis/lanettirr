import { pluginStreams } from "./pluginrun.mjs";

const activeTimers = new Map();

function safeSend(msg) {
	if (!process.connected || typeof process.send !== "function") return false;
	try {
		process.send(msg, (err) => {
			if (err) { /* parent IPC channel closed */ }
		});
		return true;
	} catch {
		return false;
	}
}

process.on("disconnect", () => {
	for (const iv of activeTimers.values()) clearInterval(iv);
	activeTimers.clear();
});

process.on("message", async (msg) => {
	if (!msg || typeof msg !== "object") return;
	if (msg.cancel) {
		const iv = activeTimers.get(msg.rid);
		if (iv) {
			clearInterval(iv);
			activeTimers.delete(msg.rid);
		}
		return;
	}
	const { rid, type, id } = msg;
	const sink = [];
	const iv = setInterval(() => {
		if (!safeSend({ rid, snap: sink })) {
			clearInterval(iv);
			activeTimers.delete(rid);
		}
	}, 700);
	activeTimers.set(rid, iv);
	try {
		await pluginStreams(type, id, sink, (...a) => console.log(...a));
	} catch (e) {
		console.log("child err", e?.message || String(e));
	} finally {
		clearInterval(iv);
		activeTimers.delete(rid);
	}
	safeSend({ rid, snap: sink, done: true });
});
