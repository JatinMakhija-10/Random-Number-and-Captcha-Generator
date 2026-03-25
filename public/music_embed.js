(() => {
	let audioContext = null;

	function ensureAudioContext() {
		if (!audioContext) {
			const Ctx = window.AudioContext || window.webkitAudioContext;
			if (!Ctx) {
				return null;
			}
			audioContext = new Ctx();
		}

		if (audioContext.state === "suspended") {
			audioContext.resume().catch(() => {});
		}

		return audioContext;
	}

	function charToFrequency(character) {
		const code = character.charCodeAt(0);
		const semitone = code % 24;
		return 220 * Math.pow(2, semitone / 12);
	}

	function playCaptchaTone(captcha) {
		const ctx = ensureAudioContext();
		if (!ctx || !captcha) {
			return;
		}

		const now = ctx.currentTime;
		const chars = String(captcha).slice(0, 6).split("");

		chars.forEach((char, index) => {
			const start = now + index * 0.08;
			const end = start + 0.16;
			const oscillator = ctx.createOscillator();
			const gain = ctx.createGain();

			oscillator.type = index % 2 === 0 ? "triangle" : "sine";
			oscillator.frequency.setValueAtTime(charToFrequency(char), start);

			gain.gain.setValueAtTime(0.0001, start);
			gain.gain.exponentialRampToValueAtTime(0.07, start + 0.03);
			gain.gain.exponentialRampToValueAtTime(0.0001, end);

			oscillator.connect(gain);
			gain.connect(ctx.destination);
			oscillator.start(start);
			oscillator.stop(end);
		});
	}

	window.addEventListener("pointerdown", ensureAudioContext, { once: true });
	window.addEventListener("keydown", ensureAudioContext, { once: true });

	window.addEventListener("qp:captcha", (event) => {
		if (!event || !event.detail) {
			return;
		}
		playCaptchaTone(event.detail.value);
	});
})();
