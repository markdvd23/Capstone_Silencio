// Builds Silencio_GoogleForms.gs from the same statement data used for the .docx (build.js)
// Usage: node gen_gs.js <out.gs>
const fs = require("fs");
const src = fs.readFileSync(__dirname + "/build.js", "utf8");
const grab = (start, end) => src.slice(src.indexOf(start), src.indexOf(end));
const consts = grab("const TITLE", "const OPEN_Q") + grab("const PART_I", "// ---------- helpers");
const data = new Function(consts + "; return { TITLE, DESC, PRIVACY, PART_I, PART_II, PART_C };")();

const gs = `/**
 * Silencio – Capstone 2 Evaluation Forms (Google Forms builder)
 *
 * Creates three Google Forms (Library Staff and Librarians, IT Professionals,
 * Students) plus ONE Google Sheet that collects all responses, one tab per form.
 * Statements are the same as Capstone2_SurveyEvaluationForm_Silencio.docx.
 *
 * Run createSilencioForms() once. The edit and share links are written to the
 * execution log and to a "Links" tab in the response sheet.
 */

const PROJECT_TITLE = ${JSON.stringify(data.TITLE)};

const DESCRIPTION = ${JSON.stringify(data.DESC)};

const PRIVACY = ${JSON.stringify(data.PRIVACY)};

const OPEN_QUESTION = "Overall, what improvements would you recommend to enhance Silencio and provide a better user experience and overall system effectiveness?";

const SCALE = [
  "6 – Strongly Agree",
  "5 – Agree",
  "4 – Somewhat Agree",
  "3 – Somewhat Disagree",
  "2 – Disagree",
  "1 – Strongly Disagree",
];

// [characteristic, [[sub-characteristic, [statements...]], ...]]
const PART_I = ${JSON.stringify(data.PART_I, null, 2)};

const PART_II = ${JSON.stringify(data.PART_II, null, 2)};

const PART_C = ${JSON.stringify(data.PART_C, null, 2)};

const FORMS = [
  { key: "A", tab: "A - Library Staff", title: "Silencio Evaluation – Library Staff and Librarians", parts: [["", PART_I]] },
  { key: "B", tab: "B - IT Professionals", title: "Silencio Evaluation – IT Professionals",
    parts: [["Part I", PART_I], ["Part II", PART_II]] },
  { key: "C", tab: "C - Students", title: "Silencio Evaluation – Students (Library Users)", parts: [["", PART_C]] },
];

function createSilencioForms() {
  const ss = SpreadsheetApp.create("Silencio Evaluation – Responses");
  const links = [["Form", "Edit URL (for your group)", "Share URL (send to respondents)"]];

  FORMS.forEach(function (spec) {
    const form = buildForm(spec);
    form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
    links.push([spec.title, form.getEditUrl(), form.getPublishedUrl()]);
    Logger.log(spec.title + "\\n  Edit:  " + form.getEditUrl() + "\\n  Share: " + form.getPublishedUrl());
    renameResponseTab(ss, form, spec.tab);
  });

  // Links tab, and remove the empty default sheet
  const linkSheet = ss.insertSheet("Links", 0);
  linkSheet.getRange(1, 1, links.length, 3).setValues(links);
  linkSheet.getRange(1, 1, 1, 3).setFontWeight("bold");
  linkSheet.autoResizeColumns(1, 3);
  const blank = ss.getSheetByName("Sheet1");
  if (blank) ss.deleteSheet(blank);

  Logger.log("Responses sheet: " + ss.getUrl());
}

function buildForm(spec) {
  const form = FormApp.create(spec.title);
  form.setDescription("Project Title: " + PROJECT_TITLE + "\\n\\n" + DESCRIPTION);
  form.setProgressBar(true);
  form.setAllowResponseEdits(false);
  form.setConfirmationMessage("THANK YOU for evaluating Silencio! Your response has been recorded.");

  // ---- Section 1: Data Privacy Consent ----
  form.addSectionHeaderItem().setTitle("DATA PRIVACY CONSENT").setHelpText(PRIVACY);
  const consent = form.addMultipleChoiceItem()
    .setTitle("Do you agree to the Data Privacy Consent above?")
    .setRequired(true);
  consent.setChoices([
    consent.createChoice("I agree", FormApp.PageNavigationType.CONTINUE),
    consent.createChoice("I do not agree", FormApp.PageNavigationType.SUBMIT),
  ]);

  // ---- Section 2: Respondent information ----
  form.addPageBreakItem().setTitle("Respondent Information");
  form.addTextItem().setTitle("Name (Optional)").setRequired(false);
  form.addTextItem().setTitle("Age").setRequired(true)
    .setValidation(FormApp.createTextValidation()
      .requireNumberBetween(10, 100)
      .setHelpText("Please enter your age as a number.")
      .build());
  form.addListItem().setTitle("Sex").setRequired(true)
    .setChoiceValues(["Male", "Female", "Prefer not to say"]);
  form.addTextItem().setTitle("Occupation/Position").setRequired(true);

  // ---- Rating sections: one page per ISO/IEC 25010 characteristic ----
  const directions = "Please indicate your level of agreement with each statement using the six-point scale, from 6 (Strongly Agree) to 1 (Strongly Disagree).";
  let n = 1;
  spec.parts.forEach(function (part) {
    const partLabel = part[0];
    part[1].forEach(function (characteristic) {
      const charName = characteristic[0];
      form.addPageBreakItem()
        .setTitle((partLabel ? partLabel + " – " : "") + charName)
        .setHelpText(directions);
      characteristic[1].forEach(function (sub) {
        form.addSectionHeaderItem().setTitle(sub[0]);
        sub[1].forEach(function (statement) {
          form.addMultipleChoiceItem()
            .setTitle(n + ". " + statement)
            .setChoiceValues(SCALE)
            .setRequired(true);
          n++;
        });
      });
    });
  });

  // ---- Last section: open-ended question ----
  form.addPageBreakItem().setTitle("Recommendations");
  form.addParagraphTextItem().setTitle(OPEN_QUESTION).setRequired(false);

  return form;
}

// The response tab is created asynchronously; find it by its linked form and rename it.
function renameResponseTab(ss, form, name) {
  const formId = form.getId();
  for (let attempt = 0; attempt < 10; attempt++) {
    SpreadsheetApp.flush();
    const sheets = SpreadsheetApp.openById(ss.getId()).getSheets();
    for (let i = 0; i < sheets.length; i++) {
      const url = sheets[i].getFormUrl();
      if (url && FormApp.openByUrl(url).getId() === formId) {
        sheets[i].setName(name);
        return;
      }
    }
    Utilities.sleep(1000);
  }
  Logger.log("Could not find the response tab for " + form.getTitle() + "; it keeps its default name.");
}
`;
if (!process.argv[2]) { console.error("usage: node gen_gs.js <out.gs>"); process.exit(1); }
fs.writeFileSync(process.argv[2], gs, "utf8");
const count = (p) => p.reduce((a, c) => a + c[1].reduce((b, s) => b + s[1].length, 0), 0);
console.log("A", count(data.PART_I), "B", count(data.PART_I) + count(data.PART_II), "C", count(data.PART_C));
