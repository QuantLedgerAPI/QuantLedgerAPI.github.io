(function () {
  const API_ORIGIN = 'https://quantledger-ghost-kitchen-3yplwqtnha-uc.a.run.app';
  const runBtn = document.getElementById('ql-tb-run');
  const fileEl = document.getElementById('ql-tb-file');
  const csvEl = document.getElementById('ql-tb-csv');
  const engEl = document.getElementById('ql-tb-engine');
  const jurEl = document.getElementById('ql-tb-jur');
  const naicsEl = document.getElementById('ql-tb-naics');
  const statusEl = document.getElementById('ql-tb-status');
  const kpiEl = document.getElementById('ql-tb-kpis');
  const tbodyEl = document.getElementById('ql-tb-tbody');
  const priceEl = document.getElementById('ql-tb-price');
  if (!runBtn) return;

  function esc(v) {
    return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function fmtUsd(v) {
    const n = Number(v || 0);
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  fileEl?.addEventListener('change', (ev) => {
    const f = ev.target?.files?.[0];
    if (!f || !csvEl) return;
    const reader = new FileReader();
    reader.onload = () => {
      csvEl.value = String(reader.result || '');
      if (statusEl) statusEl.textContent = `Loaded ${f.name} (${f.size.toLocaleString('en-US')} bytes) in local browser memory — click Run Bridge Preview.`;
    };
    reader.readAsText(f);
  });

  async function runBridgePreview() {
    runBtn.disabled = true;
    if (statusEl) statusEl.textContent = 'Verifying Debits == Credits & executing deterministic CPU solver in RAM...';
    try {
      const resp = await fetch(`${API_ORIGIN}/v1/public/ledger-bridge-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          raw_ledger_data: csvEl?.value || null,
          source_format: 'auto',
          engine_code: engEl?.value || 'BI-21',
          jurisdiction: (jurEl?.value || 'DE').trim().toUpperCase(),
          naics_or_sic: (naicsEl?.value || '332710').trim(),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.detail || `HTTP ${resp.status}`);

      const prov = data.ledger_bridge_provenance || {};
      const tie = prov.trial_balance_tie_out || {};
      const roll = prov.gaap_financial_rollup || {};
      const hk = data.headline_kpis || {};
      const hkPairs = Object.entries(hk).slice(0, 3).map(([k, v]) => [k.replace(/_/g, ' '), typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(v)]);

      if (kpiEl) {
        const cards = [
          ['Tie-Out Status', tie.is_in_balance ? 'PASS ($0.00 Var)' : `OUT OF BAL (${fmtUsd(tie.out_of_balance_variance_usd)})`],
          ['Total Debits == Credits', fmtUsd(tie.total_debits_usd)],
          ['GAAP Revenue', fmtUsd(roll.annual_revenue_usd)],
          ['Normalized EBITDA', fmtUsd(roll.normalized_adjusted_ebitda_usd)],
          ...hkPairs,
        ];
        kpiEl.innerHTML = cards.map(([k, v]) => `<div class="kpi-box"><div class="k-lbl">${esc(k)}</div><div class="k-val">${esc(v)}</div></div>`).join('');
      }

      const trail = prov.account_audit_trail || [];
      if (tbodyEl) {
        tbodyEl.innerHTML = trail.map((r) => `<tr>
          <td><code>${esc(r.account_code || '—')}</code></td>
          <td><strong>${esc(r.account_name)}</strong></td>
          <td style="color:#34d399;">${fmtUsd(r.debit_usd)}</td>
          <td style="color:#93bcff;">${fmtUsd(r.credit_usd)}</td>
          <td><code>${esc(r.mapped_gaap_bucket)}</code></td>
        </tr>`).join('');
      }

      if (statusEl) {
        statusEl.textContent = `Verified ${tie.accounts_parsed_count || 0} accounts (${prov.detected_erp_format || 'csv'}) & solved ${engEl?.value || 'BI-21'} in ${prov.bridge_execution_ms || 0} ms.`;
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = `Bridge preview error: ${err?.message || err}`;
    } finally {
      runBtn.disabled = false;
    }
  }

  runBtn.addEventListener('click', runBridgePreview);

  async function initPayPal() {
    try {
      const cfgResp = await fetch(`${API_ORIGIN}/v1/public/checkout/config`);
      if (!cfgResp.ok) return;
      const cfg = await cfgResp.json();
      if (priceEl && cfg.workpaper_price_usd) priceEl.textContent = `$${cfg.workpaper_price_usd}`;
      const ppBox = document.getElementById('ql-tb-paypal');
      if (!cfg.paypal_enabled || !cfg.paypal_client_id || !ppBox) return;

      const sdk = document.createElement('script');
      sdk.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(cfg.paypal_client_id)}&currency=USD&intent=capture`;
      sdk.async = true;
      sdk.onload = () => {
        if (!window.paypal) return;
        ppBox.style.display = 'block';
        window.paypal.Buttons({
          style: { layout: 'vertical', shape: 'rect', label: 'pay' },
          createOrder: async () => {
            const r = await fetch(`${API_ORIGIN}/v1/public/checkout/create-order`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ engine_code: 'LEDGER-BRIDGE', jurisdiction: jurEl?.value || 'DE' }),
            });
            const out = await r.json();
            if (!r.ok) throw new Error(out?.detail || 'Order error');
            return out.order_id;
          },
          onApprove: async (data) => {
            if (statusEl) statusEl.textContent = 'Payment verified — compiling 5-tab QuickBooks/Xero Trial-Balance .xlsx workpaper...';
            const r = await fetch(`${API_ORIGIN}/v1/public/checkout/capture-and-download-xlsx`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                order_id: data.orderID,
                engine_code: 'LEDGER-BRIDGE',
                jurisdiction: (jurEl?.value || 'DE').trim().toUpperCase(),
                naics_or_sic: (naicsEl?.value || '332710').trim(),
                structured_inputs: {
                  raw_ledger_data: csvEl?.value || null,
                  source_format: 'auto',
                  target_engine_code: engEl?.value || 'BI-21',
                },
              }),
            });
            if (!r.ok) throw new Error('Workpaper download failed');
            const blob = await r.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `QuantLedger_${engEl?.value || 'BI-21'}_Trial_Balance_Workpaper.xlsx`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            if (statusEl) statusEl.textContent = 'Downloaded 5-tab formula-linked .xlsx workpaper!';
          },
        }).render('#ql-tb-paypal');
      };
      document.head.appendChild(sdk);
    } catch {
      // Keep API & MCP buttons active offline
    }
  }

  initPayPal();
})();
