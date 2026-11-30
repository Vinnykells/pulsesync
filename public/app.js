(() => {
  const state = {
    sources: [],
    events: [],
    lastIdempotencyKey: "seed-kells-lead-001",
    scenario: "valid",
    autoPoll: true,
    pollTimer: null,
    activeModalEventId: null,
  };

  const els = {
    healthBadge: document.getElementById("health-badge"),
    healthDot: document.getElementById("health-dot"),
    healthText: document.getElementById("health-text"),
    autoRefreshBtn: document.getElementById("auto-refresh-btn"),
    autoRefreshDot: document.getElementById("auto-refresh-dot"),
    autoRefreshLabel: document.getElementById("auto-refresh-label"),
    refreshNowBtn: document.getElementById("refresh-now-btn"),
    openSourcesBtn: document.getElementById("open-sources-btn"),

    kpiTotal: document.getElementById("kpi-total"),
    kpiAttemptsSub: document.getElementById("kpi-attempts-sub"),
    kpiProcessed: document.getElementById("kpi-processed"),
    kpiDuplicates: document.getElementById("kpi-duplicates"),
    kpiFailed: document.getElementById("kpi-failed"),

    simSource: document.getElementById("sim-source"),
    simIdempotencyKey: document.getElementById("sim-idempotency-key"),
    regenKeyBtn: document.getElementById("regen-key-btn"),
    simHmacMode: document.getElementById("sim-hmac-mode"),
    simSecret: document.getElementById("sim-secret"),
    simPayload: document.getElementById("sim-payload"),
    simEndpointPreview: document.getElementById("sim-endpoint-preview"),
    sendWebhookBtn: document.getElementById("send-webhook-btn"),
    quickSimulateBtn: document.getElementById("quick-simulate-btn"),
    simResponseBox: document.getElementById("sim-response-box"),
    simResponseStatus: document.getElementById("sim-response-status"),
    simResponseTime: document.getElementById("sim-response-time"),
    simResponseBody: document.getElementById("sim-response-body"),

    filterSearch: document.getElementById("filter-search"),
    filterStatus: document.getElementById("filter-status"),
    eventsTbody: document.getElementById("events-tbody"),

    eventModal: document.getElementById("event-modal"),
    closeEventModal: document.getElementById("close-event-modal"),
    modalStatusBadge: document.getElementById("modal-status-badge"),
    modalEventSubtitle: document.getElementById("modal-event-subtitle"),
    modalRetryBtn: document.getElementById("modal-retry-btn"),
    modalErrorBanner: document.getElementById("modal-error-banner"),
    modalNormalizedJson: document.getElementById("modal-normalized-json"),
    modalRawJson: document.getElementById("modal-raw-json"),
    modalDeliveryLogs: document.getElementById("modal-delivery-logs"),

    sourcesModal: document.getElementById("sources-modal"),
    closeSourcesModal: document.getElementById("close-sources-modal"),
    createSourceForm: document.getElementById("create-source-form"),
    newSourceName: document.getElementById("new-source-name"),
    newSourceSlug: document.getElementById("new-source-slug"),
    newSourceSlack: document.getElementById("new-source-slack"),
    newSourceSecretBanner: document.getElementById("new-source-secret-banner"),
    sourcesList: document.getElementById("sources-list"),
  };

  const escapeHtml = (input) =>
    String(input ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const randomKey = (prefix = "lead") =>
    `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  const sampleValidLead = () => {
    const leads = [
      {
        name: "Elena Rostova",
        email: "Elena.Rostova@VanguardAI.io",
        company: "Vanguard AI",
        budget: 14500,
        source: "landing-page",
        eventType: "lead.captured",
        notes: "Needs real-time Slack lead routing for inbound enterprise demos.",
      },
      {
        name: "Tunde Bakare",
        email: "tunde@paygrid.africa",
        company: "PayGrid Technologies",
        budget: 8200,
        source: "partner-referral",
        eventType: "lead.captured",
        notes: "Migrating legacy Zapier workflows to PulseSync.",
      },
      {
        name: "Maya Lin",
        email: "maya@kinetixcloud.com",
        company: "Kinetix Cloud",
        budget: 24000,
        source: "pricing-page",
        eventType: "lead.enterprise",
        notes: "Requested HMAC verification and audit log retention.",
      },
    ];
    const picked = leads[Math.floor(Math.random() * leads.length)];
    return {
      ...picked,
      metadata: {
        simulator: true,
        submittedAt: new Date().toISOString(),
      },
    };
  };

  const statusPillClass = (status) => {
    switch (status) {
      case "PROCESSED":
        return "border border-emerald-500/30 bg-emerald-500/10 text-emerald-400";
      case "FAILED":
        return "border border-rose-500/30 bg-rose-500/10 text-rose-400";
      case "DUPLICATE":
        return "border border-amber-500/30 bg-amber-500/10 text-amber-400";
      default:
        return "border border-sky-500/30 bg-sky-500/10 text-sky-400";
    }
  };

  const formatRelativeTime = (iso) => {
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    return new Date(iso).toLocaleDateString();
  };

  const computeHmacSha256Hex = async (payloadText, secret) => {
    const enc = new TextEncoder();
    const key = await window.crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = await window.crypto.subtle.sign("HMAC", key, enc.encode(payloadText));
    return Array.from(new Uint8Array(sig))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  };

  const selectScenarioButton = (scenario) => {
    state.scenario = scenario;
    document.querySelectorAll(".scenario-btn").forEach((btn) => {
      const isSelected = btn.dataset.scenario === scenario;
      btn.className = isSelected
        ? "scenario-btn rounded-lg border border-indigo-500/50 bg-indigo-500/15 px-3 py-2 text-left text-xs font-medium text-indigo-200 transition"
        : "scenario-btn rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-left text-xs font-medium text-zinc-300 transition hover:border-zinc-700";
    });
  };

  const getMostRecentProcessedKey = () => {
    const recentProcessed = state.events.find((e) => e.status === "PROCESSED");
    return recentProcessed?.idempotencyKey || "seed-kells-dup-004";
  };

  const applyScenario = (scenario, options = {}) => {
    selectScenarioButton(scenario);

    if (scenario === "valid") {
      els.simIdempotencyKey.value = randomKey("lead");
      els.simPayload.value = JSON.stringify(sampleValidLead(), null, 2);
    } else if (scenario === "invalid") {
      els.simIdempotencyKey.value = randomKey("bad");
      els.simPayload.value = JSON.stringify(
        {
          name: "A",
          email: "not-an-email",
          budget: -500,
          source: "",
        },
        null,
        2
      );
    } else if (scenario === "duplicate") {
      if (!options.preserveKey) {
        const recentProcessed = state.events.find((e) => e.status === "PROCESSED");
        if (
          recentProcessed?.source?.slug &&
          Array.from(els.simSource.options).some((opt) => opt.value === recentProcessed.source.slug)
        ) {
          els.simSource.value = recentProcessed.source.slug;
          updateEndpointPreview();
        }
        els.simIdempotencyKey.value = getMostRecentProcessedKey();
      }
      els.simPayload.value = JSON.stringify(sampleValidLead(), null, 2);
    } else if (scenario === "failure") {
      els.simIdempotencyKey.value = randomKey("fail");
      els.simPayload.value = JSON.stringify(
        {
          ...sampleValidLead(),
          notes: "Triggered with simulated Slack outage to test 3x backoff + retry.",
        },
        null,
        2
      );
    }
  };

  const fetchHealth = async () => {
    try {
      const res = await fetch("/api/health");
      const data = await res.json();
      if (res.ok && data.database === "connected") {
        els.healthDot.className = "h-2 w-2 rounded-full bg-emerald-400";
        els.healthText.textContent = `Neon Postgres • ${data.dbLatencyMs}ms • Slack: ${
          data.slackMode === "live" ? "Live" : "Simulated"
        }`;
      } else {
        els.healthDot.className = "h-2 w-2 rounded-full bg-rose-400";
        els.healthText.textContent = "Database Degraded";
      }
    } catch {
      els.healthDot.className = "h-2 w-2 rounded-full bg-rose-400";
      els.healthText.textContent = "Server Offline";
    }
  };

  const fetchSources = async () => {
    try {
      const res = await fetch("/api/sources");
      const data = await res.json();
      state.sources = data.sources || [];

      const previousSlug = els.simSource.value;
      els.simSource.innerHTML = state.sources
        .map(
          (src) =>
            `<option value="${escapeHtml(src.slug)}">${escapeHtml(src.name)} (${escapeHtml(
              src.slug
            )})${src.isActive ? "" : " [PAUSED]"}</option>`
        )
        .join("");

      if (previousSlug && state.sources.some((s) => s.slug === previousSlug)) {
        els.simSource.value = previousSlug;
      } else if (state.sources.some((s) => s.slug === "kellshub-leads")) {
        els.simSource.value = "kellshub-leads";
      }

      updateEndpointPreview();
      renderSourcesList();
    } catch (err) {
      console.error("Failed to fetch sources:", err);
    }
  };

  const updateEndpointPreview = () => {
    const slug = els.simSource.value || "kellshub-leads";
    els.simEndpointPreview.textContent = `POST /api/webhooks/ingest/${slug}`;
  };

  const fetchEvents = async () => {
    try {
      const params = new URLSearchParams();
      if (els.filterStatus.value && els.filterStatus.value !== "ALL") {
        params.set("status", els.filterStatus.value);
      }
      if (els.filterSearch.value.trim()) {
        params.set("search", els.filterSearch.value.trim());
      }
      params.set("limit", "60");

      const res = await fetch(`/api/events?${params.toString()}`);
      const data = await res.json();

      if (data.metrics) {
        els.kpiTotal.textContent = data.metrics.totalIngested ?? 0;
        els.kpiProcessed.textContent = data.metrics.processed ?? 0;
        els.kpiDuplicates.textContent = data.metrics.duplicatesBlocked ?? 0;
        els.kpiFailed.textContent = data.metrics.failed ?? 0;
        els.kpiAttemptsSub.textContent = `${data.metrics.totalDeliveryAttempts ?? 0} total Slack delivery attempts`;
      }

      state.events = data.events || [];
      const firstNonDup = state.events.find((e) => e.status !== "DUPLICATE");
      if (firstNonDup && !state.lastIdempotencyKey) {
        state.lastIdempotencyKey = firstNonDup.idempotencyKey;
      }

      renderEventsTable();
    } catch (err) {
      console.error("Failed to fetch events:", err);
    }
  };

  const renderEventsTable = () => {
    if (!state.events.length) {
      els.eventsTbody.innerHTML = `
        <tr>
          <td colspan="6" class="px-4 py-12 text-center text-zinc-500">
            No webhook events match the current filter. Use the simulator to send a test lead.
          </td>
        </tr>`;
      return;
    }

    els.eventsTbody.innerHTML = state.events
      .map((event) => {
        const norm = event.normalizedPayload || {};
        const dupeBadge =
          event.duplicateCount > 0
            ? `<span class="mt-1 inline-block rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">+${event.duplicateCount} dupe${
                event.duplicateCount === 1 ? "" : "s"
              } blocked</span>`
            : "";

        const canRetry = event.status === "FAILED" || event.status === "PENDING";

        return `
          <tr class="group cursor-pointer transition hover:bg-zinc-900/90" data-event-id="${escapeHtml(event.id)}">
            <td class="px-4 py-3 align-top">
              <span class="inline-flex rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${statusPillClass(
                event.status
              )}">${escapeHtml(event.status)}</span>
              <div>${dupeBadge}</div>
            </td>
            <td class="px-4 py-3 align-top">
              <div class="font-medium text-zinc-100">${escapeHtml(norm.fullName || "Unnamed Lead")}</div>
              <div class="text-[11px] text-zinc-400">
                ${escapeHtml(norm.email || "—")} • ${escapeHtml(norm.company || "Independent")}
              </div>
              <div class="mt-1 flex items-center gap-1.5 font-mono text-[10px] text-zinc-500">
                <span class="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">${escapeHtml(
                  event.source?.slug || "unknown"
                )}</span>
                <span>${escapeHtml(norm.budgetFormatted || "")}</span>
              </div>
            </td>
            <td class="px-4 py-3 align-top">
              <div class="max-w-[160px] truncate font-mono text-[11px] text-zinc-300" title="${escapeHtml(
                event.idempotencyKey
              )}">
                ${escapeHtml(event.idempotencyKey)}
              </div>
              <button
                type="button"
                class="use-key-btn mt-1 text-[10px] text-indigo-400 opacity-80 hover:underline group-hover:opacity-100"
                data-key="${escapeHtml(event.idempotencyKey)}"
                data-source-slug="${escapeHtml(event.source?.slug || "")}"
              >
                Use in duplicate test
              </button>
            </td>
            <td class="px-4 py-3 align-top font-mono text-zinc-300">
              ${escapeHtml(event.attempts)} / 3
            </td>
            <td class="px-4 py-3 align-top text-zinc-400" title="${escapeHtml(event.createdAt)}">
              ${escapeHtml(formatRelativeTime(event.createdAt))}
            </td>
            <td class="px-4 py-3 text-right align-top">
              <div class="inline-flex items-center gap-1.5">
                ${
                  canRetry
                    ? `<button
                        type="button"
                        class="retry-row-btn rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/25"
                        data-retry-id="${escapeHtml(event.id)}"
                      >
                        Retry
                      </button>`
                    : ""
                }
                <button
                  type="button"
                  class="inspect-row-btn rounded-md border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700"
                  data-event-id="${escapeHtml(event.id)}"
                >
                  Inspect
                </button>
              </div>
            </td>
          </tr>`;
      })
      .join("");
  };

  const openEventModal = async (eventId) => {
    state.activeModalEventId = eventId;
    els.eventModal.classList.remove("hidden");
    els.eventModal.classList.add("flex");

    try {
      const res = await fetch(`/api/events/${eventId}`);
      const data = await res.json();
      const event = data.event;
      if (!event) return;

      els.modalStatusBadge.className = `rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${statusPillClass(
        event.status
      )}`;
      els.modalStatusBadge.textContent = event.status;
      els.modalEventSubtitle.textContent = `ID: ${event.id} • Key: ${event.idempotencyKey} • Source: ${event.source?.name}`;

      if (event.errorMessage) {
        els.modalErrorBanner.textContent = `Last Error: ${event.errorMessage}`;
        els.modalErrorBanner.classList.remove("hidden");
      } else {
        els.modalErrorBanner.classList.add("hidden");
      }

      if (event.status === "FAILED" || event.status === "PENDING") {
        els.modalRetryBtn.classList.remove("hidden");
      } else {
        els.modalRetryBtn.classList.add("hidden");
      }

      els.modalNormalizedJson.textContent = JSON.stringify(event.normalizedPayload, null, 2);
      els.modalRawJson.textContent = JSON.stringify(event.rawPayload, null, 2);

      const logs = event.deliveryLogs || [];
      if (!logs.length) {
        els.modalDeliveryLogs.innerHTML = `<p class="text-xs text-zinc-500">No downstream delivery attempts recorded for this event.</p>`;
      } else {
        els.modalDeliveryLogs.innerHTML = logs
          .map((log) => {
            const ok = log.responseStatus >= 200 && log.responseStatus < 300;
            return `
              <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs">
                <div class="flex items-center gap-2.5">
                  <span class="rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                    ok
                      ? "bg-emerald-500/10 text-emerald-400"
                      : "bg-rose-500/10 text-rose-400"
                  }">HTTP ${escapeHtml(log.responseStatus)}</span>
                  <span class="font-mono text-zinc-300">Attempt #${escapeHtml(log.attemptNumber)} → ${escapeHtml(
              log.destination
            )}</span>
                </div>
                <span class="font-mono text-[11px] text-zinc-500">${escapeHtml(
                  new Date(log.createdAt).toLocaleString()
                )}</span>
                <div class="w-full font-mono text-[11px] text-zinc-400">${escapeHtml(
                  log.responseBody || ""
                )}</div>
              </div>`;
          })
          .join("");
      }
    } catch (err) {
      console.error("Failed to open modal:", err);
    }
  };

  const closeEventModal = () => {
    state.activeModalEventId = null;
    els.eventModal.classList.add("hidden");
    els.eventModal.classList.remove("flex");
  };

  const retryEvent = async (eventId, triggerBtn = null) => {
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = "Retrying...";
    }

    try {
      await fetch(`/api/events/${eventId}/retry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      await fetchEvents();
      if (state.activeModalEventId === eventId) {
        await openEventModal(eventId);
      }
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = "Retry";
      }
    }
  };

  const sendSimulatedWebhook = async () => {
    const slug = els.simSource.value || "kellshub-leads";
    const rawText = els.simPayload.value;
    const idempotencyKey = els.simIdempotencyKey.value.trim();

    const headers = {
      "Content-Type": "application/json",
    };

    if (idempotencyKey) {
      headers["x-idempotency-key"] = idempotencyKey;
    }

    if (state.scenario === "failure") {
      headers["x-simulate-failure"] = "true";
    }

    const hmacMode = els.simHmacMode.value;
    if (hmacMode === "valid") {
      const hex = await computeHmacSha256Hex(rawText, els.simSecret.value);
      headers["x-webhook-signature"] = `sha256=${hex}`;
    } else if (hmacMode === "invalid") {
      headers["x-webhook-signature"] = "sha256=" + "0".repeat(64);
    }

    els.sendWebhookBtn.disabled = true;
    els.sendWebhookBtn.textContent =
      state.scenario === "failure"
        ? "Dispatching (3x Backoff Retry Demo)..."
        : "Dispatching Webhook...";

    const started = performance.now();
    try {
      const res = await fetch(`/api/webhooks/ingest/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers,
        body: rawText,
      });
      const elapsedMs = Math.round(performance.now() - started);
      const data = await res.json();

      if (res.status === 201 || res.status === 202) {
        if (data.idempotencyKey) {
          state.lastIdempotencyKey = data.idempotencyKey;
        }
      }

      els.simResponseBox.classList.remove("hidden");
      els.simResponseTime.textContent = `${elapsedMs}ms`;
      els.simResponseStatus.textContent = `HTTP ${res.status}`;
      els.simResponseStatus.className =
        res.status >= 200 && res.status < 300
          ? "rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-400"
          : "rounded bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-400";
      els.simResponseBody.textContent = JSON.stringify(data, null, 2);

      await fetchEvents();
    } catch (err) {
      els.simResponseBox.classList.remove("hidden");
      els.simResponseStatus.textContent = "ERROR";
      els.simResponseStatus.className =
        "rounded bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-400";
      els.simResponseBody.textContent = err instanceof Error ? err.message : "Request failed";
    } finally {
      els.sendWebhookBtn.disabled = false;
      els.sendWebhookBtn.textContent = "Dispatch Webhook Request";
    }
  };

  const renderSourcesList = () => {
    if (!state.sources.length) {
      els.sourcesList.innerHTML = `<p class="text-xs text-zinc-500">No webhook sources found.</p>`;
      return;
    }

    els.sourcesList.innerHTML = state.sources
      .map(
        (src) => `
          <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5 text-xs">
            <div>
              <div class="flex items-center gap-2">
                <span class="font-semibold text-white">${escapeHtml(src.name)}</span>
                <span class="rounded px-1.5 py-0.5 font-mono text-[10px] ${
                  src.isActive
                    ? "bg-emerald-500/10 text-emerald-400"
                    : "bg-zinc-800 text-zinc-400"
                }">${src.isActive ? "ACTIVE" : "PAUSED"}</span>
              </div>
              <div class="mt-1 font-mono text-[11px] text-zinc-400">
                POST ${escapeHtml(src.ingestPath)} • Secret: ${escapeHtml(src.secretKeyMasked)}
              </div>
              <div class="mt-0.5 text-[11px] text-zinc-500">
                ${escapeHtml(src._count?.events ?? 0)} ingested events • Slack: ${
          src.slackWebhookUrl ? "Custom URL" : "Env / Simulated"
        }
              </div>
            </div>
            <button
              type="button"
              class="toggle-source-btn rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              data-source-id="${escapeHtml(src.id)}"
              data-next-active="${src.isActive ? "false" : "true"}"
            >
              ${src.isActive ? "Pause" : "Activate"}
            </button>
          </div>`
      )
      .join("");
  };

  const startAutoPoll = () => {
    if (state.pollTimer) clearInterval(state.pollTimer);
    if (state.autoPoll) {
      state.pollTimer = setInterval(() => {
        void fetchEvents();
      }, 5000);
    }
  };

  // Event Listeners
  document.querySelectorAll(".scenario-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyScenario(btn.dataset.scenario));
  });

  els.simSource.addEventListener("change", updateEndpointPreview);

  els.regenKeyBtn.addEventListener("click", () => {
    els.simIdempotencyKey.value = randomKey("lead");
  });

  els.sendWebhookBtn.addEventListener("click", () => void sendSimulatedWebhook());

  els.quickSimulateBtn.addEventListener("click", () => {
    void sendSimulatedWebhook();
  });

  els.refreshNowBtn.addEventListener("click", () => {
    void fetchHealth();
    void fetchSources();
    void fetchEvents();
  });

  els.autoRefreshBtn.addEventListener("click", () => {
    state.autoPoll = !state.autoPoll;
    els.autoRefreshLabel.textContent = state.autoPoll ? "ON" : "OFF";
    els.autoRefreshDot.className = state.autoPoll
      ? "h-1.5 w-1.5 rounded-full bg-emerald-400"
      : "h-1.5 w-1.5 rounded-full bg-zinc-500";
    startAutoPoll();
  });

  els.filterStatus.addEventListener("change", () => void fetchEvents());
  els.filterSearch.addEventListener("input", () => void fetchEvents());

  els.eventsTbody.addEventListener("click", (e) => {
    const useKeyBtn = e.target.closest(".use-key-btn");
    if (useKeyBtn) {
      e.stopPropagation();
      const key = useKeyBtn.dataset.key || "";
      const sourceSlug = useKeyBtn.dataset.sourceSlug || "";
      state.lastIdempotencyKey = key;
      if (
        sourceSlug &&
        Array.from(els.simSource.options).some((opt) => opt.value === sourceSlug)
      ) {
        els.simSource.value = sourceSlug;
        updateEndpointPreview();
      }
      els.simIdempotencyKey.value = key;
      applyScenario("duplicate", { preserveKey: true });
      return;
    }

    const retryBtn = e.target.closest(".retry-row-btn");
    if (retryBtn) {
      e.stopPropagation();
      void retryEvent(retryBtn.dataset.retryId, retryBtn);
      return;
    }

    const row = e.target.closest("tr[data-event-id]");
    if (row) {
      void openEventModal(row.dataset.eventId);
    }
  });

  els.closeEventModal.addEventListener("click", closeEventModal);
  els.eventModal.addEventListener("click", (e) => {
    if (e.target === els.eventModal) closeEventModal();
  });
  els.modalRetryBtn.addEventListener("click", () => {
    if (state.activeModalEventId) {
      void retryEvent(state.activeModalEventId, els.modalRetryBtn);
    }
  });

  els.openSourcesBtn.addEventListener("click", () => {
    els.sourcesModal.classList.remove("hidden");
    els.sourcesModal.classList.add("flex");
  });
  els.closeSourcesModal.addEventListener("click", () => {
    els.sourcesModal.classList.add("hidden");
    els.sourcesModal.classList.remove("flex");
  });
  els.sourcesModal.addEventListener("click", (e) => {
    if (e.target === els.sourcesModal) {
      els.sourcesModal.classList.add("hidden");
      els.sourcesModal.classList.remove("flex");
    }
  });

  els.createSourceForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      name: els.newSourceName.value.trim(),
      ...(els.newSourceSlug.value.trim() ? { slug: els.newSourceSlug.value.trim() } : {}),
      ...(els.newSourceSlack.value.trim()
        ? { slackWebhookUrl: els.newSourceSlack.value.trim() }
        : {}),
    };

    const res = await fetch("/api/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();

    if (res.ok && data.source) {
      els.newSourceName.value = "";
      els.newSourceSlug.value = "";
      els.newSourceSlack.value = "";
      els.newSourceSecretBanner.innerHTML = `Created <strong>${escapeHtml(
        data.source.name
      )}</strong>. Save signing secret (shown once): <code class="font-mono text-white">${escapeHtml(
        data.source.secretKey
      )}</code>`;
      els.newSourceSecretBanner.classList.remove("hidden");
      await fetchSources();
    } else {
      els.newSourceSecretBanner.textContent = data.error || "Failed to create source";
      els.newSourceSecretBanner.classList.remove("hidden");
    }
  });

  els.sourcesList.addEventListener("click", async (e) => {
    const btn = e.target.closest(".toggle-source-btn");
    if (!btn) return;
    const id = btn.dataset.sourceId;
    const isActive = btn.dataset.nextActive === "true";

    await fetch(`/api/sources/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive }),
    });
    await fetchSources();
  });

  // Initialize
  applyScenario("valid");
  void fetchHealth();
  void fetchSources();
  void fetchEvents();
  startAutoPoll();
})();
