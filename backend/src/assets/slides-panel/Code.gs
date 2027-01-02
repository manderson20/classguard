/**
 * The ClassGuard panel in Google Slides. ClassGuard made this file for your
 * server: copy it again from ClassPulse Admin when a new version says so.
 *
 * A question is kept in the presentation itself, in the alt text of a small label
 * beside the slide. Nothing is sent anywhere from here. ClassGuard reads the
 * labels when a teacher brings the presentation in or updates it.
 * @OnlyCurrentDoc
 */
var ADDRESS = '__ADDRESS__';
var LABEL = 'ClassGuard Question'; // ClassGuard looks for this alt text title

function onOpen() {
  SlidesApp.getUi().createAddonMenu().addItem('Add Questions', 'showPanel').addToUi();
}

function onInstall() {
  onOpen();
}

function showPanel() {
  var page = HtmlService.createTemplateFromFile('Panel');
  page.link = ADDRESS + '/classpulse/lessons/new?slides=' + encodeURIComponent(SlidesApp.getActivePresentation().getId());
  SlidesApp.getUi().showSidebar(page.evaluate().setTitle('ClassGuard'));
}

function openSlide_() {
  var selection = SlidesApp.getActivePresentation().getSelection();
  var page = selection && selection.getCurrentPage();
  return page && page.getPageType() === SlidesApp.PageType.SLIDE ? page.asSlide() : null;
}

function slideById_(id) {
  var slide = SlidesApp.getActivePresentation().getSlideById(id);
  if (!slide) throw new Error('That slide isn’t in the presentation any more.');
  return slide;
}

function labels_(slide) {
  return slide.getShapes().filter(function (shape) { return shape.getTitle() === LABEL; });
}

function read_(slide) {
  var label = labels_(slide)[0];
  if (!label) return null;
  try { return JSON.parse(label.getDescription()); } catch (e) { return null; }
}

// The slide that is open, with its question, for the panel
function current() {
  var slide = openSlide_();
  if (!slide) return null;
  var id = slide.getObjectId();
  var number = SlidesApp.getActivePresentation().getSlides().map(function (s) { return s.getObjectId(); }).indexOf(id) + 1;
  return { id: id, number: number, question: read_(slide) };
}

function save(slideId, question, words) {
  var slide = slideById_(slideId);
  var old = labels_(slide);
  // Beside the slide: students never see it, and it isn't in the picture of the slide
  var label = old[0] || slide.insertShape(SlidesApp.ShapeType.ROUND_RECTANGLE,
    SlidesApp.getActivePresentation().getPageWidth() + 12, 0, 170, 70);
  old.slice(1).forEach(function (extra) { extra.remove(); });
  label.setTitle(LABEL).setDescription(JSON.stringify(question));
  label.getFill().setSolidFill('#1e3a5f');
  label.getBorder().setTransparent();
  label.getText().setText(words);
  label.getText().getTextStyle().setFontSize(10).setForegroundColor('#ffffff');
}

function remove(slideId) {
  labels_(slideById_(slideId)).forEach(function (label) { label.remove(); });
}
