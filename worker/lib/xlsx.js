import { analyze, compareCutoffs, METHOD_INFO } from './engine.js';

function escXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safe(value) {
  if (typeof value === 'string' && /^[=+\-@]/.test(value)) return "'" + value;
  return value;
}

function joinNames(names, sep = ' · ') {
  return names.map(String).join(sep);
}

function cellXml(value, style = 0) {
  if (value === null || value === undefined) return '<c/>';
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c s="${style}"><v>${value}</v></c>`;
  }
  const text = escXml(safe(value));
  return `<c t="inlineStr" s="${style}"><is><t xml:space="preserve">${text}</t></is></c>`;
}

function rowXml(values) {
  let out = '<row>';
  for (const v of values) out += cellXml(v);
  out += '</row>';
  return out;
}

function sheetXml(rows) {
  let out = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  out += '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
  out += '<sheetData>';
  for (const r of rows) out += rowXml(r);
  out += '</sheetData></worksheet>';
  return out;
}

function buildZip(entries) {
  // entries: [{name, data: Uint8Array}]
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const records = [];
  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const dv = new DataView(localHeader.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true); // version
    dv.setUint16(6, 0, true); // flags
    dv.setUint16(8, 0, true); // method STORE
    dv.setUint16(10, 0, true); // mod time
    dv.setUint16(12, 0, true); // mod date
    dv.setUint32(14, crc, true);
    dv.setUint32(18, data.length, true);
    dv.setUint32(22, data.length, true);
    dv.setUint16(26, nameBytes.length, true);
    dv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);
    records.push({ entry, nameBytes, crc, offset, localHeader });
    offset += localHeader.length + data.length;
  }
  // Build full buffer
  let totalSize = 0;
  for (const rec of records) totalSize += rec.localHeader.length + rec.entry.data.length;
  const cdStart = totalSize;
  let cdSize = 0;
  const cdBuffers = [];
  for (const rec of records) {
    const nameBytes = rec.nameBytes;
    const data = rec.entry.data;
    const cd = new Uint8Array(46 + nameBytes.length);
    const dv = new DataView(cd.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(8, 0, true);
    dv.setUint16(10, 0, true);
    dv.setUint16(12, 0, true);
    dv.setUint16(14, 0, true);
    dv.setUint32(16, rec.crc, true);
    dv.setUint32(20, data.length, true);
    dv.setUint32(24, data.length, true);
    dv.setUint16(28, nameBytes.length, true);
    dv.setUint16(30, 0, true);
    dv.setUint16(32, 0, true);
    dv.setUint16(34, 0, true);
    dv.setUint16(36, 0, true);
    dv.setUint32(38, 0, true);
    dv.setUint32(42, rec.offset, true);
    cd.set(nameBytes, 46);
    cdBuffers.push(cd);
    cdSize += cd.length + nameBytes.length; // name already in cd
  }
  // Actually cd length includes name; recalc
  let cdTotal = 0;
  for (const cd of cdBuffers) cdTotal += cd.length;

  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, records.length, true);
  edv.setUint16(10, records.length, true);
  edv.setUint32(12, cdTotal, true);
  edv.setUint32(16, cdStart, true);
  edv.setUint16(20, 0, true);

  const total = cdStart + cdTotal + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const rec of records) {
    out.set(rec.localHeader, pos); pos += rec.localHeader.length;
    out.set(rec.entry.data, pos); pos += rec.entry.data.length;
  }
  for (const cd of cdBuffers) {
    out.set(cd, pos); pos += cd.length;
  }
  out.set(eocd, pos);
  return out;
}

// CRC32
let crcTable = null;
function crc32(data) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function textBytes(s) {
  return new TextEncoder().encode(s);
}

export function buildXlsx(ds, Z, method, cutoff, references, comparisonCutoffs) {
  const analysis = analyze(ds, Z, method, cutoff, references);
  let comparison = null;
  if (comparisonCutoffs && comparisonCutoffs.length) {
    comparison = compareCutoffs(ds, Z, method, comparisonCutoffs, references);
  }
  const methodInfo = METHOD_INFO[method];
  const generated = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const clustersSorted = analysis.clusters.slice().sort((a, b) => {
    const ka = a.has_reference ? 0 : 1;
    const kb = b.has_reference ? 0 : 1;
    if (ka !== kb) return ka - kb;
    if (b.size !== a.size) return b.size - a.size;
    return a.id - b.id;
  });
  const refGroups = analysis.reference_groups;
  const refs = analysis.references;

  const sheets = [];

  // Summary
  const summaryRows = [];
  summaryRows.push(['ADMET Gower Cluster Explorer — clustering export']);
  summaryRows.push(['Generated', generated]);
  summaryRows.push([]);
  const infoRows = [
    ['Dataset', ds.filename],
    ['Linkage method', `${methodInfo.label} (${method})`],
    ['Cut height (Gower distance)', Number(analysis.cutoff.toFixed(3))],
    ['Optimal leaf ordering', 'On (scipy.cluster.hierarchy.optimal_leaf_ordering)'],
    ['Compounds', analysis.n],
    ['Clusters', analysis.cluster_count],
    ['Singletons', analysis.singleton_count],
    ['Largest cluster', analysis.largest_cluster_size],
    ['References selected', refs.length ? refs.join(', ') : '—'],
    ['Matrix', 'Gower distance matrix from CSV (not recomputed)'],
  ];
  for (const r of infoRows) summaryRows.push(r);
  if (!methodInfo.valid_for_gower) {
    summaryRows.push(['Method note', methodInfo.note]);
  }
  summaryRows.push([]);
  summaryRows.push(['Reference groups (deduplicated by cluster)']);
  summaryRows.push(['Reference compounds', 'Cluster', 'Cluster size', 'All members (sample)', 'Status']);
  if (refGroups.length) {
    for (const g of refGroups) {
      summaryRows.push([g.references.join(', '), g.code, g.size, joinNames(g.members), 'Reference match']);
    }
  } else {
    summaryRows.push(['No reference compounds selected.']);
  }
  sheets.push({ name: 'Summary', rows: summaryRows });

  // Cluster membership
  const cmRows = [['Cluster', 'Compound count', 'Reference compounds', 'Member compounds', 'Status']];
  for (const c of clustersSorted) {
    cmRows.push([c.code, c.size, c.references.length ? c.references.join(', ') : '—', joinNames(c.members), c.status]);
  }
  sheets.push({ name: 'Cluster membership', rows: cmRows });

  // Compound assignment
  const caRows = [['Compound', 'Cluster', 'Cluster size', 'Is reference', 'Co-cluster references']];
  for (const c of clustersSorted) {
    for (const member of c.members) {
      const others = c.references.filter((r) => r !== member);
      caRows.push([member, c.code, c.size, refs.includes(member) ? 'Yes' : '', others.length ? others.join(', ') : '—']);
    }
  }
  sheets.push({ name: 'Compound assignment', rows: caRows });

  // Reference groups
  const rgRows = [['Reference compound', 'Cluster', 'Cluster size', 'Other references in cluster', 'Cluster members']];
  if (refGroups.length) {
    for (const g of refGroups) {
      for (const ref of g.references) {
        const others = g.references.filter((r) => r !== ref);
        rgRows.push([ref, g.code, g.size, others.length ? others.join(', ') : '—', joinNames(g.members)]);
      }
    }
  } else {
    rgRows.push(['No reference compounds selected.']);
  }
  sheets.push({ name: 'Reference groups', rows: rgRows });

  // Cutoff comparison
  if (comparison) {
    const ccRows = [['Cutoff', 'Clusters', 'Singletons', 'Largest cluster', 'Reference clusters', 'Membership changes vs previous cutoff']];
    for (const rd of comparison.rows) {
      const groups = rd.reference_groups;
      const groupText = groups.length
        ? groups.map((g) => `${g.references.join(', ')} → ${g.code} (${g.size})`).join('; ')
        : '—';
      const changeParts = [];
      for (const ch of rd.changes) {
        let label = ch.kind === 'merged'
          ? `merged: ${ch.references.join(', ')} → ${ch.code} (${ch.size_after})`
          : `${ch.references.join(', ')}: ${ch.size_before} → ${ch.size_after}`;
        if (ch.added && ch.added.length) label += `; +${ch.added.length} (${ch.added.slice(0, 12).join(', ')}${ch.added.length > 12 ? '…' : ''})`;
        if (ch.removed && ch.removed.length) label += `; −${ch.removed.length} (${ch.removed.slice(0, 12).join(', ')}${ch.removed.length > 12 ? '…' : ''})`;
        if (ch.kind !== 'merged' && !(ch.added && ch.added.length) && !(ch.removed && ch.removed.length)) label += '; no membership change';
        changeParts.push(label);
      }
      ccRows.push([
        Number(rd.cutoff.toFixed(3)),
        rd.cluster_count,
        rd.singleton_count,
        rd.largest_cluster_size,
        groupText,
        changeParts.length ? changeParts.join(' | ') : (comparison.rows[0] === rd ? 'Baseline' : '—'),
      ]);
    }
    ccRows.push([]);
    ccRows.push(['Reference stability across compared cutoffs']);
    ccRows.push(['Reference', 'Trajectory', 'Grouped with (all cutoffs)', 'Grouped with (any cutoff)', 'Same members at every cutoff']);
    for (const stab of comparison.stability) {
      const traj = stab.trajectory.map((t) => `${t.cutoff.toFixed(2)}: ${t.code} (${t.size})`).join(' → ');
      ccRows.push([
        stab.reference,
        traj,
        stab.grouped_with_all_cutoffs.length ? stab.grouped_with_all_cutoffs.join(', ') : '—',
        stab.grouped_with_any_cutoff.length ? stab.grouped_with_any_cutoff.join(', ') : '—',
        stab.member_set_stable ? 'Yes' : 'No',
      ]);
    }
    sheets.push({ name: 'Cutoff comparison', rows: ccRows });
  }

  // Build workbook XML
  const sheetEntries = [];
  for (let i = 0; i < sheets.length; i++) {
    const s = sheets[i];
    const xml = sheetXml(s.rows);
    sheetEntries.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: textBytes(xml) });
  }

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>
${sheets.map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n')}
</sheets>
</workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
</Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
</Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const entries = [
    { name: '[Content_Types].xml', data: textBytes(contentTypes) },
    { name: '_rels/.rels', data: textBytes(rootRels) },
    { name: 'xl/workbook.xml', data: textBytes(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: textBytes(workbookRels) },
    ...sheetEntries,
  ];

  const zip = buildZip(entries);
  const cutoffLabel = analysis.cutoff.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  const filename = `admet_clusters_${method}_cut${cutoffLabel}.xlsx`;
  return { bytes: zip, filename };
}