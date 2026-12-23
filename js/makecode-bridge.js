/**
 * MakeCode Maker -> BS6 3D Engine & ML Studio Bridge (100% Offline, Zero Dependencies)
 * ====================================================================================
 * Parses any of these formats exported/copied from maker.makecode.com
 * ("Show data · Simulator" -> Blue Download CSV button OR Copy button):
 *   1. Raw serial text lines:
 *        TPS_pct: 45
 *        ECT_C: 98
 *        RPM: 3000
 *        Inj_ms_x10: 46
 *        Soot_pct: 32
 *        MIL: 1
 *   2. MakeCode wide CSV (e.g. `time (Simulator),TPS_pct,ECT_C,RPM,Inj_ms_x10,Soot_pct,MIL`)
 *   3. MakeCode tall/event CSV (e.g. `time,name,value` or `time,source,value`)
 *   4. Standard BS6 Workshop CSV (`timestamp,tps,ect,rpm,inj_ms,afr,soot,mil,label`)
 */
(function (global) {
  function normKey(k) {
    const s = String(k || "").trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (s === "tps_pct" || s === "tps" || s.indexOf("tps") === 0) return "tps";
    if (s === "ect_c" || s === "ect" || s.indexOf("ect") === 0) return "ect";
    if (s === "rpm" || s.indexOf("rpm") === 0) return "rpm";
    if (s === "inj_ms_x10") return "inj_ms_x10";
    if (s === "inj_ms" || s.indexOf("inj") === 0) return "inj_ms";
    if (s === "soot_pct" || s === "soot" || s.indexOf("soot") === 0) return "soot";
    if (s === "afr") return "afr";
    if (s === "mil") return "mil";
    if (s === "label") return "label";
    if (s === "timestamp" || s === "time" || s.indexOf("time") === 0) return "timestamp";
    if (s === "kit") return "kit";
    return s;
  }

  function finalizeRow(raw, idx, baseTs) {
    const tps = isFinite(raw.tps) ? Math.max(0, Math.min(100, Number(raw.tps))) : 0;
    const ect = isFinite(raw.ect) ? Number(raw.ect) : 82;
    const soot = isFinite(raw.soot) ? Math.max(0, Math.min(100, Number(raw.soot))) : 30;

    let inj_ms;
    if (isFinite(raw.inj_ms)) {
      inj_ms = Number(raw.inj_ms);
    } else if (isFinite(raw.inj_ms_x10)) {
      inj_ms = Number(raw.inj_ms_x10) / 10.0;
    } else {
      inj_ms = 1.6 + (tps / 100.0) * 6.8;
    }

    let rpm = isFinite(raw.rpm) ? Math.round(Number(raw.rpm)) : Math.round(820 + tps * 50);
    let mil = isFinite(raw.mil) ? (Number(raw.mil) > 0 ? 1 : 0) : ((ect >= 95 || ect <= -20 || soot >= 80) ? 1 : 0);

    // Derive BS6 fault / DTC / regen / AFR / DPF temp consistently with workshop physics
    let fault = "NONE";
    let dtc = "NONE";
    let regen = 0;
    let label = raw.label ? String(raw.label).trim() : "";

    if (ect <= -20) {
      fault = "ECT_SENSOR_OPEN"; dtc = "P0118"; mil = 1;
      if (!label) label = "Sensor_Disconnect";
    } else if (ect >= 95) {
      fault = "ENGINE_OVERHEAT"; dtc = "P0217"; mil = 1;
      if (!label) label = "Overheat_Fault";
    } else if (soot >= 80) {
      fault = "DPF_SOOT_CLOG"; dtc = "P2463"; mil = 1;
      if (!label) label = "DPF_Clog";
    } else {
      if (!label) label = "Normal";
    }

    // Detect active DPF regen signature (inj_ms boosted while soot is dropping)
    const expectedInj = 1.6 + (tps / 100.0) * 6.8;
    if (inj_ms > expectedInj + 1.0 && ect < 95 && ect > -20) {
      regen = 1;
      mil = 0;
      fault = "NONE";
      dtc = "NONE";
    }

    const afr = isFinite(raw.afr)
      ? Number(raw.afr)
      : Number(
          (fault === "ECT_SENSOR_OPEN" ? 12.4
            : fault === "ENGINE_OVERHEAT" ? 13.1
            : regen ? 13.6
            : Math.max(12.6, 14.7 - (tps / 100.0) * 1.6)).toFixed(2)
        );

    const dpf_temp = regen ? 615.0 : Math.round(240.0 + (rpm / 6000.0) * 210.0);
    const ts = isFinite(raw.timestamp) && Number(raw.timestamp) > 1000000
      ? Math.round(Number(raw.timestamp))
      : baseTs + idx;

    return {
      timestamp: ts,
      kit: raw.kit || "MK",
      tps: Number(tps.toFixed(1)),
      ect: Number(ect.toFixed(1)),
      ect_display: Number(ect.toFixed(1)),
      rpm: rpm,
      inj_ms: Number(inj_ms.toFixed(2)),
      afr: afr,
      soot: Number(soot.toFixed(1)),
      dpf_temp: dpf_temp,
      mil: mil,
      regen: regen,
      fault: fault,
      dtc: dtc,
      label: label,
      source: "MakeCode",
    };
  }

  function parseCsvLine(line) {
    const out = [];
    let cur = "", inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQ = !inQ;
      } else if ((ch === "," || ch === "\t") && !inQ) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function parseMakeCodeData(text) {
    const rawText = String(text || "").trim();
    if (!rawText) return [];
    const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return [];

    const baseTs = Math.floor(Date.now() / 1000);
    const rows = [];

    // 1. Detect raw MakeCode Serial Console text (`TPS_pct: 45`, `ECT_C: 98`, ...)
    const kvRegex = /^([A-Za-z0-9_ ()]+)\s*[:=]\s*(-?\d+(?:\.\d+)?)\s*$/;
    const kvLines = lines.filter((l) => kvRegex.test(l));
    if (kvLines.length >= 2 && kvLines.length >= lines.length * 0.4) {
      let cur = {};
      const flush = () => {
        if (Object.keys(cur).length >= 2) {
          rows.push(finalizeRow(cur, rows.length, baseTs));
        }
        cur = {};
      };
      for (const line of lines) {
        const m = line.match(kvRegex);
        if (!m) continue;
        const k = normKey(m[1]);
        const v = parseFloat(m[2]);
        if (k === "tps" && cur.tps !== undefined) {
          flush();
        } else if (cur[k] !== undefined && Object.keys(cur).length >= 4) {
          flush();
        }
        cur[k] = v;
      }
      flush();
      if (rows.length) return rows;
    }

    // 2. CSV / TSV parsing (Wide MakeCode CSV, Tall MakeCode CSV, or Standard Workshop CSV)
    const firstCols = parseCsvLine(lines[0]);
    const hdr = firstCols.map(normKey);

    // Tall/event format: columns include (time, source/name, value)
    const hasNameCol = hdr.indexOf("name") >= 0 || hdr.indexOf("source") >= 0 || hdr.indexOf("metric") >= 0 || hdr.indexOf("sensor") >= 0;
    const hasValCol = hdr.indexOf("value") >= 0 || hdr.indexOf("val") >= 0;
    if (hasNameCol && hasValCol && hdr.indexOf("tps") < 0) {
      const nameIdx = Math.max(hdr.indexOf("name"), hdr.indexOf("source"), hdr.indexOf("metric"), hdr.indexOf("sensor"));
      const valIdx = Math.max(hdr.indexOf("value"), hdr.indexOf("val"));
      const timeIdx = hdr.indexOf("timestamp");
      let cur = {};
      let lastT = null;
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        if (cols.length <= Math.max(nameIdx, valIdx)) continue;
        const k = normKey(cols[nameIdx]);
        const v = parseFloat(cols[valIdx]);
        const t = timeIdx >= 0 ? cols[timeIdx] : null;
        if (k === "tps" && cur.tps !== undefined) {
          rows.push(finalizeRow(cur, rows.length, baseTs));
          cur = {};
        } else if (lastT !== null && t !== null && Math.abs(parseFloat(t) - parseFloat(lastT)) > 0.15 && Object.keys(cur).length >= 4) {
          rows.push(finalizeRow(cur, rows.length, baseTs));
          cur = {};
        }
        if (isFinite(v)) cur[k] = v;
        lastT = t;
      }
      if (Object.keys(cur).length >= 2) rows.push(finalizeRow(cur, rows.length, baseTs));
      return rows;
    }

    // Wide CSV format (MakeCode Simulator Download OR Standard Workshop CSV)
    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]);
      if (cols.length < 2) continue;
      const obj = {};
      for (let c = 0; c < Math.min(hdr.length, cols.length); c++) {
        const k = hdr[c];
        const raw = cols[c];
        if (!raw && raw !== "0") continue;
        if (k === "label" || k === "kit") {
          obj[k] = raw;
        } else {
          const num = parseFloat(raw);
          if (isFinite(num)) obj[k] = num;
        }
      }
      if (isFinite(obj.tps) || isFinite(obj.ect) || isFinite(obj.rpm) || isFinite(obj.soot)) {
        rows.push(finalizeRow(obj, rows.length, baseTs));
      }
    }
    return rows;
  }

  function toWorkshopCsv(rows) {
    const header = "timestamp,tps,ect,rpm,inj_ms,afr,soot,mil,label\n";
    return header + rows.map((r) =>
      [r.timestamp, r.tps, r.ect, r.rpm, r.inj_ms, r.afr, r.soot, r.mil, r.label].join(",")
    ).join("\n");
  }

  global.MakeCodeBridge = {
    parse: parseMakeCodeData,
    toWorkshopCsv: toWorkshopCsv,
  };
})(window);
