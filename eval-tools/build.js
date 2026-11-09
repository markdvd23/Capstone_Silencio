// Builds the Capstone 2 evaluation form .docx (Forms A, B, C + results templates).
// The PART_I / PART_II / PART_C arrays below are the single source of the statement
// text; gen_gs.js reads them from this file to build the Google Forms script.
// Usage: node build.js <out.docx>
const fs = require("fs");
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType,
  AlignmentType, ShadingType, BorderStyle, PageBreak, VerticalAlign, HeightRule,
  Footer, PageNumber,
} = require("docx");

const OUT = process.argv[2];
const FONT = "Arial";
const W = 10080; // content width (Letter, 0.75" margins)
const STMT = 6480, COL = 600;
const COLS = [STMT, COL, COL, COL, COL, COL, COL];
const BLANK = "____________________";

const TITLE = "SILENCIO: Wireless Sensor Conversational Noise Detection and Location Alert System for T.I.P. QC Library";
const DESC = "Silencio is a wireless sensor noise monitoring and location alert system for the T.I.P. QC Library. Battery-powered table units, each with a MAX9814 sound sensor and an RGB LED indicator, send noise readings through an ESP32 zone coordinator to a local server, which confirms sustained conversation and alerts librarians on a web dashboard with the exact table location. Silencio never records audio or conversations; it measures only loudness levels. With this, we would like your cooperation by completing this survey form to help us evaluate the quality and assess the level of acceptability of the system to you as our target user.";
const PRIVACY = "I understand and agree that by filling out this form I am allowing the Technological Institute of the Philippines to collect, process, use, share, and disclose my personal information for internship and also to store it as long as necessary for the fulfillment of the stated purpose and in accordance with applicable laws, including the Data Privacy Act of 2012 and its Implementing Rules and Regulations, and the T.I.P. Privacy Policy. The purpose and extent of collection, use, sharing, disclosure, and storage of my personal information was explained to me.";
const DIRECTIONS = "Please indicate your level of agreement with each statement by placing a check mark ( ✔ ) in the corresponding column using the six-point scale with verbal descriptions ranging from 1 (lowest) to 6 (highest).";
const OPEN_Q = "Overall, what improvements would you recommend to enhance Silencio and provide a better user experience and overall system effectiveness?";

// ---------- statements ----------
const PART_I = [
  ["FUNCTIONAL SUITABILITY", [
    ["Functional Completeness", [
      "Silencio includes all the features needed to monitor noise at the study tables: the Live Monitor, Floor Map, Alerts, and incident logging.",
      "Silencio shows each table's noise status as quiet (green), moderate (yellow), or violation (red) on both the table LED and the dashboard.",
      "Silencio notifies me of violations both on the dashboard and by email.",
      "Silencio lets me acknowledge, resolve, or snooze each alert and record its outcome.",
    ]],
    ["Functional Correctness", [
      "Silencio identifies the correct table where sustained conversation is happening.",
      "The noise readings and status shown on the dashboard match the actual noise at the table.",
      "Silencio does not raise alerts for brief sounds such as a dropped book or a moved chair.",
      "The violation and incident logs record the correct table, time, and noise level.",
    ]],
    ["Functional Appropriateness", [
      "Silencio helps me locate the source of noise without patrolling the whole library.",
      "The table LED encourages students to lower their voices before staff need to approach them.",
      "Escalating unaddressed alerts (flashing red LED and email) ensures that no violation is left unhandled.",
    ]],
  ]],
  ["INTERACTION CAPABILITY", [
    ["Appropriateness Recognizability", [
      "The purpose of Silencio, monitoring conversational noise and alerting staff to its location, is clear and understandable.",
      "Silencio is an appropriate solution to the noise problems of the library's group study areas.",
      "I am confident that Silencio measures only noise levels and does not record conversations.",
    ]],
    ["Learnability", [
      "I learned to use the Silencio dashboard quickly, with little or no training.",
      "The meaning of each LED color (green, yellow, red, flashing red, blue) is easy to learn.",
    ]],
    ["Operability", [
      "I can acknowledge, resolve, or snooze an alert in a few simple steps.",
      "Moving between the Live Monitor, Floor Map, and Alerts pages is straightforward.",
    ]],
    ["User Engagement", [
      "The color-coded floor map is clear, consistent, and visually appealing.",
      "The dashboard presents the important information without clutter.",
    ]],
    ["User Assistance", [
      "Each alert gives enough information (table number, zone, and dB level) for me to act right away.",
      "Silencio clearly marks tables that are offline or not reporting instead of showing them as quiet.",
      "The labels and messages on the dashboard help me understand what to do next.",
    ]],
  ]],
];

const PART_II = [
  ["PERFORMANCE EFFICIENCY", [
    ["Time Behaviour", [
      "The table LED turns yellow within a second when the table becomes louder than the room.",
      "A sustained conversation is confirmed and shown on the dashboard within 30 seconds.",
      "The dashboard updates live readings every few seconds without noticeable delay.",
    ]],
    ["Resource Utilization", [
      "The dashboard and server run smoothly on a standard library workstation without slowing it down.",
      "The table units run on battery power for a practical period before needing to be recharged.",
    ]],
    ["Capacity", [
      "Silencio handles several active table units and zone coordinators at the same time without missed readings.",
      "The database stores and retrieves large numbers of readings and logs without slowing down the dashboard.",
    ]],
  ]],
  ["COMPATIBILITY", [
    ["Co-existence", [
      "Silencio operates alongside the library's existing Wi-Fi network without interference, because only the zone coordinator joins the network.",
    ]],
    ["Interoperability", [
      "The table units, zone coordinator, server, database, and dashboard exchange data correctly as one system.",
    ]],
  ]],
  ["RELIABILITY", [
    ["Availability", [
      "Silencio remains available throughout library operating hours.",
      "The Devices page accurately shows which table units and zone coordinators are online.",
    ]],
    ["Fault Tolerance", [
      "Silencio continues monitoring the other tables when one table unit goes offline.",
      "Brief network interruptions do not cause false alerts or corrupted logs.",
    ]],
    ["Recoverability", [
      "The table units and zone coordinator reconnect automatically after a power or network interruption.",
      "Stored readings, alerts, and logs remain intact after the server restarts.",
    ]],
  ]],
  ["SECURITY", [
    ["Confidentiality", [
      "Only signed-in users can access the dashboard, and staff can see only their assigned building.",
      "Silencio stores only noise levels, node IDs, timestamps, and violation status; no audio is recorded or stored.",
    ]],
    ["Integrity", [
      "Only the administrator can change thresholds, devices, locations, and user accounts.",
    ]],
    ["Authenticity", [
      "Hashed passwords, optional multi-factor authentication, and rate-limited sign-in protect user accounts.",
    ]],
    ["Accountability", [
      "The administrative activity log records security events, such as suspicious sign-up attempts, for review.",
    ]],
  ]],
  ["MAINTAINABILITY", [
    ["Modularity", [
      "Silencio is built from separate components (table firmware, coordinator, backend, database, dashboard), so one part can be changed without affecting the others.",
    ]],
    ["Reusability", [
      "The table unit design and backend modules can be reused for other noise-sensitive spaces such as exam rooms and laboratories.",
    ]],
    ["Modifiability", [
      "Thresholds and alert sensitivity can be changed from the dashboard without reprogramming the devices.",
      "The detection algorithms can be updated on the server without reflashing the table units.",
    ]],
  ]],
  ["FLEXIBILITY", [
    ["Adaptability", [
      "The dashboard works properly on Google Chrome, Microsoft Edge, and Mozilla Firefox.",
      "Device network settings can be changed over a serial connection without installing new firmware.",
    ]],
    ["Scalability", [
      "New table units can be registered and appear on the floor map without changing the existing configuration.",
      "New buildings, floors, and zone coordinators can be added as the deployment grows.",
    ]],
    ["Installability", [
      "Silencio can be installed on a different library workstation with minimal setup.",
    ]],
  ]],
];

const PART_C = [
  ["FUNCTIONAL SUITABILITY", [
    ["Functional Completeness", [
      "The table LED shows whether my table is quiet (green), getting loud (yellow), or too loud (red).",
      "The LED returns to green shortly after we stop talking.",
    ]],
    ["Functional Correctness", [
      "The LED turned yellow or red only when my table was actually talking loudly.",
      "Brief sounds, such as a dropped book or a moved chair, did not turn the LED red.",
    ]],
    ["Functional Appropriateness", [
      "The LED helped me notice and lower my voice without a librarian having to approach us.",
      "Silencio helps keep the group study area quiet.",
    ]],
  ]],
  ["INTERACTION CAPABILITY", [
    ["Appropriateness Recognizability", [
      "I understood what the Silencio table unit is for.",
    ]],
    ["Learnability", [
      "The meaning of each LED color is easy to remember.",
    ]],
    ["Operability", [
      "The table unit does not get in the way of studying because of its size or placement.",
    ]],
    ["User Engagement", [
      "The LED is easy to see but not distracting.",
      "The table unit looks neat and fits the library table.",
    ]],
  ]],
  ["SECURITY", [
    ["Confidentiality", [
      "I feel comfortable knowing that Silencio measures only loudness and does not record conversations.",
    ]],
  ]],
];

// ---------- helpers ----------
const run = (text, o = {}) => new TextRun({ text, font: FONT, size: o.size || 22, bold: o.bold, italics: o.italics, underline: o.underline });
const para = (children, o = {}) => new Paragraph({
  children: Array.isArray(children) ? children : [run(children, o)],
  alignment: o.align || AlignmentType.LEFT,
  spacing: { before: o.before ?? 0, after: o.after ?? 120, line: o.line || 264 },
  keepNext: o.keepNext, pageBreakBefore: o.pageBreakBefore,
});
const center = (text, o = {}) => para(text, { ...o, align: AlignmentType.CENTER });
const justify = (text, o = {}) => para(text, { ...o, align: AlignmentType.JUSTIFIED });

const border = { style: BorderStyle.SINGLE, size: 4, color: "000000" };
const borders = { top: border, bottom: border, left: border, right: border };
const cell = (children, width, o = {}) => new TableCell({
  children: Array.isArray(children) ? children : [children],
  width: { size: width, type: WidthType.DXA },
  columnSpan: o.span, borders, verticalAlign: o.valign || VerticalAlign.CENTER,
  shading: o.fill ? { type: ShadingType.CLEAR, color: "auto", fill: o.fill } : undefined,
  margins: { top: 60, bottom: 60, left: 100, right: 100 },
});
const cellText = (text, o = {}) => new Paragraph({
  children: [run(text, { size: o.size || 20, bold: o.bold, italics: o.italics })],
  alignment: o.align || AlignmentType.LEFT, spacing: { before: 0, after: 0 },
});

const LABELS = ["Strongly Agree", "Agree", "Somewhat Agree", "Somewhat Disagree", "Disagree", "Strongly Disagree"];
function headerRows() {
  return [
    new TableRow({ tableHeader: true, cantSplit: true, children: [
      cell(cellText("Statement", { bold: true, align: AlignmentType.CENTER }), STMT, { fill: "D9D9D9" }),
      ...LABELS.map((l) => cell(cellText(l, { bold: true, size: 14, align: AlignmentType.CENTER }), COL, { fill: "D9D9D9" })),
    ]}),
    new TableRow({ tableHeader: true, cantSplit: true, children: [
      cell(cellText("", {}), STMT, { fill: "D9D9D9" }),
      ...[6, 5, 4, 3, 2, 1].map((n) => cell(cellText(String(n), { bold: true, align: AlignmentType.CENTER }), COL, { fill: "D9D9D9" })),
    ]}),
  ];
}

function ratingTable(groups, startNo) {
  let n = startNo;
  const rows = [...headerRows()];
  for (const [charName, subs] of groups) {
    rows.push(new TableRow({ cantSplit: true, children: [cell(cellText(charName, { bold: true }), W, { span: 7, fill: "EDEDED" })] }));
    for (const [subName, stmts] of subs) {
      rows.push(new TableRow({ cantSplit: true, children: [cell(cellText(subName, { bold: true, italics: true }), W, { span: 7 })] }));
      for (const s of stmts) {
        rows.push(new TableRow({ cantSplit: true, children: [
          cell(cellText(`${n}. ${s}`), STMT),
          ...[0, 1, 2, 3, 4, 5].map(() => cell(cellText(""), COL)),
        ]}));
        n++;
      }
    }
  }
  return { table: new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: COLS, rows }), next: n };
}

function respondentBlock() {
  return [
    para([run("Name (Optional): ", { bold: true }), run("_______________________________   "), run("Age: ", { bold: true }), run("________   "), run("Sex: ", { bold: true }), run("____________")], { after: 160 }),
    para([run("Occupation/Position: ", { bold: true }), run("_________________________   "), run("Signature: ", { bold: true }), run("_______________________")], { after: 240 }),
  ];
}

function formSection(title, partsSpec) {
  const out = [
    center(title, { bold: true, size: 26, after: 0, pageBreakBefore: true }),
    center("QUESTIONNAIRE", { bold: true, size: 24, after: 200 }),
    para([run("Project Title: ", { bold: true }), run(TITLE)], { after: 160 }),
    justify(DESC, { after: 200 }),
    center("DATA PRIVACY CONSENT", { bold: true, after: 80 }),
    justify(PRIVACY, { after: 200 }),
    para([run("Directions: ", { bold: true }), run(DIRECTIONS)], { align: AlignmentType.JUSTIFIED, after: 200 }),
    ...respondentBlock(),
  ];
  let n = 1;
  for (const [heading, groups] of partsSpec) {
    if (heading) out.push(para(heading, { bold: true, before: 120, keepNext: true }));
    const { table, next } = ratingTable(groups, n);
    out.push(table);
    n = next;
    out.push(para("", { after: 120 }));
  }
  out.push(para(OPEN_Q, { bold: true, before: 200, keepNext: true }));
  out.push(new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: [W], rows: [new TableRow({ cantSplit: true, height: { value: 2400, rule: HeightRule.ATLEAST }, children: [cell(cellText(""), W, { valign: VerticalAlign.TOP })] })] }));
  out.push(center("THANK YOU ☺", { bold: true, size: 26, before: 240 }));
  return out;
}

function divider(title, note) {
  const out = [
    para("", { pageBreakBefore: true, after: 0 }),
    ...Array.from({ length: 12 }, () => para("", { after: 120 })),
    center(title, { bold: true, size: 40, after: 240 }),
  ];
  if (note) out.push(center(note, { italics: true, size: 20 }));
  return out;
}

function simpleTable(headers, widths, rows) {
  const total = widths.reduce((a, b) => a + b, 0);
  return new Table({
    width: { size: total, type: WidthType.DXA }, columnWidths: widths,
    rows: [
      new TableRow({ tableHeader: true, children: headers.map((h, i) => cell(cellText(h, { bold: true, align: AlignmentType.CENTER }), widths[i], { fill: "D9D9D9" })) }),
      ...rows.map((r) => new TableRow({ children: r.map((v, i) => cell(cellText(v, { align: i === 0 ? AlignmentType.LEFT : AlignmentType.CENTER, bold: r[0] === "Overall" }), widths[i])) })),
    ],
  });
}

// ---------- cover ----------
const cover = [
  ...Array.from({ length: 3 }, () => para("", { after: 120 })),
  center("Technological Institute of the Philippines", { bold: true, size: 28, after: 40 }),
  center("Quezon City", { size: 24, after: 40 }),
  center("College of Computer Studies", { size: 24, after: 360 }),
  center("IT 400 – Capstone Project 2", { bold: true, size: 26, after: 480 }),
  center("Members:", { bold: true, after: 80 }),
  ...["Nanoy, Joshua James S.", "Ambong, Vincent Redd D.", "Fernandez, Lance Cedrick M.", "Hernandez, Mark David A."].map((m) => center(`${m} / ____________`, { after: 60 })),
  para("", { after: 300 }),
  center([run("Date of Submission: ", { bold: true }), run(BLANK)], { after: 100 }),
  center([run("Section: ", { bold: true }), run(BLANK)], { after: 100 }),
  center([run("Course Instructor: ", { bold: true }), run(BLANK)], { after: 360 }),
  center([run("Title: ", { bold: true }), run(TITLE)], { after: 360 }),
  center([run("Adviser: ", { bold: true }), run(BLANK)], { after: 0 }),
];

// ---------- results ----------
// NOTE: manuscript Table 13 uses "Slightly" wording and slightly different cut-offs;
// see docs/HANDOFF.md open item 1 before the evaluation is run.
const SCALE = [
  ["6", "5.17 – 6.00", "Strongly Agree"],
  ["5", "4.34 – 5.16", "Agree"],
  ["4", "3.50 – 4.33", "Somewhat Agree"],
  ["3", "2.67 – 3.49", "Somewhat Disagree"],
  ["2", "1.84 – 2.66", "Disagree"],
  ["1", "1.00 – 1.83", "Strongly Disagree"],
];
const ISO_ROWS = ["Functional Suitability", "Interaction Capability", "Performance Efficiency", "Compatibility", "Reliability", "Security", "Maintainability", "Flexibility", "Overall"];

const results = [
  ...divider("Results & Graphs", null),
  para("Pooled Data", { bold: true, size: 26, pageBreakBefore: true, after: 160 }),
  justify("[Insert the pooled responses of all respondents per statement here.]", { italics: true, after: 240 }),
  para("Likert Scale Interpretation", { bold: true, size: 24, after: 120, keepNext: true }),
  simpleTable(["Scale", "Mean Range", "Verbal Interpretation"], [1800, 3600, 4680], SCALE),
  para("", { after: 240 }),
  para("Frequency Distribution of the Respondents", { bold: true, size: 24, after: 120, keepNext: true }),
  simpleTable(["Respondent Group", "Frequency", "Percentage"], [5040, 2520, 2520], [
    ["Library Staff and Librarians", "", ""], ["IT Professionals", "", ""], ["Students (Library Users)", "", ""], ["Overall", "", "100%"],
  ]),
  para("", { after: 240 }),
  para("Summary of Results for the ISO/IEC 25010 Evaluation", { bold: true, size: 24, after: 120, keepNext: true }),
  simpleTable(["Quality Characteristic", "Library Staff (Mean)", "IT Professionals (Mean)", "Students (Mean)", "Verbal Interpretation"], [2880, 1800, 1800, 1800, 1800],
    ISO_ROWS.map((r) => {
      const staff = ["Functional Suitability", "Interaction Capability", "Overall"].includes(r);
      const stud = staff || r === "Security";
      return [r, staff ? "" : "–", "", stud ? "" : "–", ""];
    })),
  para("Note: Library staff and librarians rate only Functional Suitability and Interaction Capability; students rate these plus Security (Confidentiality).", { italics: true, size: 18, before: 80 }),
  para("Bar Graph Representation of the ISO/IEC 25010 Evaluation", { bold: true, size: 24, pageBreakBefore: true, after: 160 }),
  justify("[Insert the bar graph of the mean rating per quality characteristic here.]", { italics: true }),
];

// ---------- assemble ----------
const children = [
  ...cover,
  ...divider("Letter of Cooperation", "[Insert the signed letter of cooperation here.]"),
  ...divider("Project Evaluation Template", "Evaluation forms for Library Staff and Librarians, IT Professionals, and Students"),
  ...formSection("EVALUATION FORM FOR LIBRARY STAFF AND LIBRARIANS", [[null, PART_I]]),
  ...formSection("EVALUATION FORM FOR IT PROFESSIONALS", [
    ["PART I. FUNCTIONAL SUITABILITY AND INTERACTION CAPABILITY", PART_I],
    ["PART II. TECHNICAL QUALITY CHARACTERISTICS", PART_II],
  ]),
  ...formSection("EVALUATION FORM FOR STUDENTS (LIBRARY USERS)", [[null, PART_C]]),
  ...divider("Proof of Respondents", "[Insert photos of respondents evaluating Silencio here.]"),
  ...results,
  ...divider("Evaluation Forms", "[Insert the scanned accomplished evaluation forms here.]"),
];

if (require.main === module) {
  if (!OUT) { console.error("usage: node build.js <out.docx>"); process.exit(1); }
  const doc = new Document({
    styles: { default: { document: { run: { font: FONT, size: 22 } } } },
    sections: [{
      properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1080, bottom: 1080, left: 1080, right: 1080 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ font: FONT, size: 18, children: [PageNumber.CURRENT] })] })] }) },
      children,
    }],
  });
  Packer.toBuffer(doc).then((b) => { fs.writeFileSync(OUT, b); console.log("wrote", OUT); });
}
