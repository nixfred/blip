// What Messages would put on a link's card, asked of the framework Messages itself uses. Run by `link-card`
// with the address on stdin; prints one line of JSON. Pictures are redrawn here as JPEG or PNG, no larger than a card.
ObjC.import('Foundation'); ObjC.import('AppKit'); ObjC.import('LinkPresentation')
function wait(done, seconds) {
  var end = Date.now() + seconds * 1000
  while (!done() && Date.now() < end) $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.03))
}
function some(v) { return v !== undefined && v !== null && !(v.isNil && v.isNil()) }
function words(md, key) {
  try { var v = md.valueForKey(key); return some(v) ? String(ObjC.unwrap(v) || '') : '' } catch (e) { return '' }
}
function picture(provider, most, kind) {
  if (!some(provider)) return ''
  var data = null, over = false
  provider.loadDataRepresentationForTypeIdentifierCompletionHandler('public.image', function (d, err) {
    if (some(d)) data = $.NSData.dataWithData(d)
    over = true
  })
  wait(function () { return over }, 6)
  if (!data) return ''
  var image = $.NSBitmapImageRep.imageRepWithData(data)
  if (!some(image)) return ''
  var w = Number(image.pixelsWide), h = Number(image.pixelsHigh)
  if (!(w > 0 && h > 0 && w * h <= 40e6)) return ''
  var by = Math.min(1, most / Math.max(w, h)), W = Math.max(1, Math.round(w * by)), H = Math.max(1, Math.round(h * by))
  var small = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
    null, W, H, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0)
  $.NSGraphicsContext.saveGraphicsState
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(small))
  image.drawInRect($.NSMakeRect(0, 0, W, H))
  $.NSGraphicsContext.restoreGraphicsState
  var out = small.representationUsingTypeProperties(kind === 'png' ? $.NSBitmapImageFileTypePNG : $.NSBitmapImageFileTypeJPEG, $({}))
  return some(out) ? String(ObjC.unwrap(out.base64EncodedStringWithOptions(0))) : ''
}
function run() {
  var raw = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  var url = $.NSURL.URLWithString($.NSString.alloc.initWithDataEncoding(raw, $.NSUTF8StringEncoding))
  if (!some(url)) return JSON.stringify({ ok: false, error: 'not a url' })
  var found = null, over = false
  var maker = $.LPMetadataProvider.alloc.init
  maker.timeout = 10
  maker.startFetchingMetadataForURLCompletionHandler(url, function (md, err) { if (some(md)) found = md; over = true })
  wait(function () { return over }, 12)
  if (!found) return JSON.stringify({ ok: false, error: over ? 'no card' : 'timed out' })
  // Where it ended up: link-card drops the card unless that is a public host.
  var at = found.URL, end = some(at) && some(at.absoluteString) ? String(ObjC.unwrap(at.absoluteString)) : ''
  return JSON.stringify({ ok: true, url: end, title: words(found, 'title').slice(0, 400), summary: words(found, 'summary').slice(0, 1200),
                          image: picture(found.imageProvider, 960, 'jpg'), icon: picture(found.iconProvider, 144, 'png') })
}
