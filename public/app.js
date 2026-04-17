const form = document.getElementById("uploadForm");
const progressWrap = document.getElementById("progressWrap");
const bar = document.getElementById("bar");
const progressText = document.getElementById("progressText");
const message = document.getElementById("message");
const playerAudio = document.getElementById("playerAudio");
const playerTitle = document.getElementById("playerTitle");
const playerCurrent = document.getElementById("playerCurrent");
const playerDuration = document.getElementById("playerDuration");
const seekBar = document.getElementById("seekBar");
const btnPlayPause = document.getElementById("btnPlayPause");
const btnStop = document.getElementById("btnStop");
const btnNext = document.getElementById("btnNext");
const btnPrev = document.getElementById("btnPrev");
const fileInput = document.getElementById("music");
const fileSummary = document.getElementById("fileSummary");
const dropZone = document.getElementById("dropZone");
const uploadQueueEl = document.getElementById("uploadQueue");
const clearQueueBtn = document.getElementById("clearQueueBtn");

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";

  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value.toFixed(unitIndex === 0 ? 0 : 2)} ${units[unitIndex]}`;
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "--:--";

  const sec = Math.ceil(seconds);
  const hh = Math.floor(sec / 3600);
  const mm = Math.floor((sec % 3600) / 60);
  const ss = sec % 60;

  if (hh > 0) {
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
  }

  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

function formatUploadSummary(files) {
  if (!files?.length) return "Chua chon tep nao.";
  const total = Array.from(files).reduce((sum, file) => sum + file.size, 0);
  return `Da chon ${files.length} tep • ${formatBytes(total)}`;
}

function formatTime(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds || 0));
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

if (form && progressWrap && bar && progressText && fileInput && fileSummary && uploadQueueEl) {
  const queueItems = [];
  let queueRunning = false;

  function setQueueMessage(text, html = false) {
    if (!message) return;

    if (html) {
      message.innerHTML = text;
    } else {
      message.textContent = text;
    }
  }

  function renderQueue() {
    uploadQueueEl.innerHTML = "";

    for (const item of queueItems) {
      const li = document.createElement("li");
      li.className = "queue-item";
      li.dataset.status = item.status;
      li.innerHTML = `
        <div class="queue-top">
          <strong title="${item.file.name}">${item.file.name}</strong>
          <span class="queue-status">${item.statusText}</span>
        </div>
        <div class="queue-progress">
          <div class="queue-progress-bar" style="width:${item.percent || 0}%"></div>
        </div>
        <div class="queue-meta">
          <span>${formatBytes(item.loaded || 0)} / ${formatBytes(item.file.size)}</span>
          <span>${item.speedText || "--"}</span>
          <span>ETA: ${item.etaText || "--:--"}</span>
          <span>${item.percent || 0}%</span>
        </div>
        <div class="queue-actions">
          <button type="button" class="retry-btn queue-retry" data-id="${item.id}" ${item.status === "error" ? "" : "disabled"}>Retry</button>
        </div>
      `;
      uploadQueueEl.appendChild(li);
    }
  }

  function syncSummary() {
    fileSummary.textContent = formatUploadSummary(queueItems.map((item) => item.file));
  }

  function addFiles(files) {
    for (const file of files) {
      if (file.type && !file.type.startsWith("audio/")) continue;

      queueItems.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        status: "pending",
        statusText: "Cho upload",
        percent: 0,
        loaded: 0,
        speedText: "--",
        etaText: "--:--",
        shareUrl: ""
      });
    }

    syncSummary();
    renderQueue();
  }

  async function uploadSingle(item) {
    return new Promise((resolve) => {
      let settled = false;

      function finishWithError(statusText) {
        if (settled) return;
        settled = true;
        item.status = "error";
        item.statusText = statusText;
        renderQueue();
        setQueueMessage(`Loi ${item.file.name}: ${statusText}`);
        resolve();
      }

      function finishWithSuccess(result) {
        if (settled) return;
        settled = true;
        item.status = "done";
        item.statusText = "Hoan tat";
        item.percent = 100;
        item.loaded = item.file.size;
        item.shareUrl = Array.isArray(result.shareUrls) ? result.shareUrls[0] : result.shareUrl || "";
        renderQueue();
        resolve();
      }

      const formData = new FormData();
      const titleValue = String(document.getElementById("title")?.value || "").trim();
      if (titleValue) formData.append("title", titleValue);
      formData.append("music", item.file);

      item.status = "uploading";
      item.statusText = "Dang tai...";
      item.percent = 0;
      item.loaded = 0;
      renderQueue();

      const xhr = new XMLHttpRequest();
      const startedAt = performance.now();
      let lastLoaded = 0;
      let lastTickAt = startedAt;
      let speedBps = 0;

      xhr.open("POST", form.dataset.uploadUrl || "/upload");
      xhr.timeout = 10 * 60 * 1000;

      xhr.upload.addEventListener("progress", (event) => {
        if (!event.lengthComputable) return;

        const now = performance.now();
        const deltaSec = (now - lastTickAt) / 1000;
        const deltaLoaded = event.loaded - lastLoaded;

        if (deltaSec > 0 && deltaLoaded >= 0) {
          const instantSpeed = deltaLoaded / deltaSec;
          speedBps = speedBps ? speedBps * 0.75 + instantSpeed * 0.25 : instantSpeed;
        }

        item.loaded = event.loaded;
        item.percent = Math.round((event.loaded / event.total) * 100);
        item.speedText = `${formatBytes(speedBps)}/s`;
        const remain = Math.max(0, event.total - event.loaded);
        item.etaText = formatEta(speedBps > 0 ? remain / speedBps : Infinity);
        renderQueue();

        const allBytes = queueItems.reduce((sum, queueItem) => sum + queueItem.file.size, 0);
        const uploadedBytes = queueItems.reduce(
          (sum, queueItem) => sum + (queueItem.status === "done" ? queueItem.file.size : queueItem.loaded || 0),
          0
        );
        const overallPercent = allBytes > 0 ? Math.round((uploadedBytes / allBytes) * 100) : 0;
        bar.style.width = `${overallPercent}%`;

        const elapsedSec = (now - startedAt) / 1000;
        progressText.textContent =
          `Queue: ${overallPercent}% | ` +
          `Dang upload: ${item.file.name} | ` +
          `${formatBytes(item.loaded)} / ${formatBytes(item.file.size)} | ` +
          `${item.speedText} | ` +
          `Con lai: ${item.etaText} | ` +
          `Da chay: ${formatEta(elapsedSec)}`;

        lastLoaded = event.loaded;
        lastTickAt = now;
      });

      xhr.onreadystatechange = () => {
        if (xhr.readyState !== 4) return;

        try {
          const result = JSON.parse(xhr.responseText || "{}");
          if (xhr.status >= 200 && xhr.status < 300 && result.ok) {
            finishWithSuccess(result);
          } else {
            finishWithError(result.message || `Upload loi (HTTP ${xhr.status || 0})`);
          }
        } catch (_error) {
          finishWithError(
            xhr.status >= 400
              ? `Server tra ve phan hoi khong hop le (HTTP ${xhr.status})`
              : "Loi he thong"
          );
        }
      };

      xhr.onerror = () => finishWithError("Khong ket noi duoc toi server");
      xhr.onabort = () => finishWithError("Upload da bi huy");
      xhr.ontimeout = () => finishWithError("Upload bi timeout");

      xhr.send(formData);
    });
  }

  async function runQueue() {
    if (queueRunning) return;

    if (!queueItems.some((item) => item.status === "pending")) {
      setQueueMessage("Khong co file nao o trang thai cho.");
      return;
    }

    queueRunning = true;
    progressWrap.classList.remove("hidden");
    setQueueMessage("");

    for (const item of queueItems) {
      if (item.status !== "pending") continue;
      await uploadSingle(item);
    }

    queueRunning = false;
    progressWrap.classList.add("hidden");

    const done = queueItems.filter((item) => item.status === "done").length;
    const errors = queueItems.filter((item) => item.status === "error").length;

    setQueueMessage(
      `Da upload xong queue: ${done} thanh cong, ${errors} loi.` +
        (done > 0 ? "<br/>Ban co the bam link o danh sach nhac sau khi reload." : ""),
      true
    );

    if (done > 0) {
      setTimeout(() => window.location.reload(), 1600);
    }
  }

  fileInput.addEventListener("change", () => {
    addFiles(Array.from(fileInput.files || []));
    fileInput.value = "";
  });

  if (dropZone) {
    dropZone.addEventListener("click", () => fileInput.click());
    dropZone.addEventListener("dragover", (event) => {
      event.preventDefault();
      dropZone.classList.add("is-dragover");
    });
    dropZone.addEventListener("dragleave", () => {
      dropZone.classList.remove("is-dragover");
    });
    dropZone.addEventListener("drop", (event) => {
      event.preventDefault();
      dropZone.classList.remove("is-dragover");
      addFiles(Array.from(event.dataTransfer?.files || []));
    });
  }

  uploadQueueEl.addEventListener("click", (event) => {
    const retryBtn = event.target.closest(".queue-retry");
    if (!retryBtn) return;

    const item = queueItems.find((entry) => entry.id === retryBtn.dataset.id);
    if (!item || item.status !== "error") return;

    item.status = "pending";
    item.statusText = "Cho retry";
    item.loaded = 0;
    item.percent = 0;
    item.speedText = "--";
    item.etaText = "--:--";
    renderQueue();
  });

  clearQueueBtn?.addEventListener("click", () => {
    if (queueRunning) return;
    queueItems.length = 0;
    syncSummary();
    renderQueue();
    setQueueMessage("Da xoa toan bo queue.");
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!queueItems.length) {
      setQueueMessage("Chua co file nao trong queue.");
      return;
    }
    runQueue();
  });
}

document.addEventListener("click", async (event) => {
  const btn = event.target.closest(".copy-btn");
  if (!btn) return;

  const relative = btn.getAttribute("data-link");
  if (!relative) return;

  const full = `${window.location.origin}${relative}`;

  try {
    await navigator.clipboard.writeText(full);
    if (message) message.textContent = `Da sao chep link: ${full}`;
  } catch (_error) {
    if (message) message.textContent = "Khong the sao chep tu dong. Ban hay sao chep thu cong.";
  }
});

document.querySelectorAll("a[href^='/']").forEach((link) => {
  link.addEventListener("click", (event) => {
    const target = event.currentTarget;
    if (target.target === "_blank") return;

    const href = target.getAttribute("href");
    if (!href || href.startsWith("#")) return;

    event.preventDefault();
    document.body.classList.add("page-leave");

    setTimeout(() => {
      window.location.href = href;
    }, 180);
  });
});

if (playerAudio && btnPlayPause && seekBar) {
  const songCards = Array.from(document.querySelectorAll(".song-card[data-src]"));
  let currentIndex = songCards.length ? 0 : -1;

  function setActiveCard(index) {
    songCards.forEach((card, cardIndex) => {
      card.classList.toggle("is-active", cardIndex === index);
    });
  }

  function getTrack(index) {
    const card = songCards[index];
    if (!card) return null;

    return {
      src: card.dataset.src,
      title: card.dataset.title || "Bai nhac"
    };
  }

  function loadTrack(index, autoPlay = false) {
    const track = getTrack(index);
    if (!track) return;

    currentIndex = index;
    playerAudio.src = track.src;
    playerTitle.textContent = track.title;
    setActiveCard(index);

    if (autoPlay) {
      playerAudio.play().catch(() => {});
    } else {
      playerAudio.load();
    }

    btnPlayPause.textContent = autoPlay ? "Pause" : "Play";
  }

  function playNext(autoPlay = true) {
    if (!songCards.length) return;
    const nextIndex = currentIndex < songCards.length - 1 ? currentIndex + 1 : 0;
    loadTrack(nextIndex, autoPlay);
  }

  function playPrev() {
    if (!songCards.length) return;
    const prevIndex = currentIndex > 0 ? currentIndex - 1 : songCards.length - 1;
    loadTrack(prevIndex, true);
  }

  songCards.forEach((card, index) => {
    const playButton = card.querySelector(".play-btn");
    if (!playButton) return;

    playButton.addEventListener("click", () => {
      loadTrack(index, true);
    });
  });

  btnPlayPause.addEventListener("click", () => {
    if (!playerAudio.src && songCards.length) {
      loadTrack(0, true);
      return;
    }

    if (playerAudio.paused) {
      playerAudio.play().catch(() => {});
      btnPlayPause.textContent = "Pause";
    } else {
      playerAudio.pause();
      btnPlayPause.textContent = "Play";
    }
  });

  if (btnStop) {
    btnStop.addEventListener("click", () => {
      playerAudio.pause();
      playerAudio.currentTime = 0;
      btnPlayPause.textContent = "Play";
    });
  }

  if (btnNext) {
    btnNext.addEventListener("click", () => playNext(true));
  }

  if (btnPrev) {
    btnPrev.addEventListener("click", playPrev);
  }

  playerAudio.addEventListener("timeupdate", () => {
    if (!Number.isFinite(playerAudio.duration) || playerAudio.duration <= 0) return;

    const progress = (playerAudio.currentTime / playerAudio.duration) * 100;
    seekBar.value = String(progress);
    playerCurrent.textContent = formatTime(playerAudio.currentTime);
  });

  playerAudio.addEventListener("loadedmetadata", () => {
    playerDuration.textContent = formatTime(playerAudio.duration);
    playerCurrent.textContent = formatTime(playerAudio.currentTime);
  });

  playerAudio.addEventListener("play", () => {
    btnPlayPause.textContent = "Pause";
  });

  playerAudio.addEventListener("pause", () => {
    if (playerAudio.currentTime === 0 || playerAudio.ended) {
      btnPlayPause.textContent = "Play";
    }
  });

  playerAudio.addEventListener("ended", () => {
    playNext(true);
  });

  seekBar.addEventListener("input", () => {
    if (!Number.isFinite(playerAudio.duration) || playerAudio.duration <= 0) return;
    const targetTime = (Number(seekBar.value) / 100) * playerAudio.duration;
    playerAudio.currentTime = targetTime;
  });

  if (songCards.length && !playerAudio.src) {
    loadTrack(0, false);
  } else if (songCards.length && playerAudio.src) {
    const activeIndex = songCards.findIndex((card) => card.dataset.src === playerAudio.getAttribute("src"));
    if (activeIndex >= 0) setActiveCard(activeIndex);
  }
}
