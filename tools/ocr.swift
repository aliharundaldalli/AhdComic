// macOS built-in OCR (Vision). A helper process that stays open:
// reads one image path per line from stdin and writes one line of JSON to stdout (positions between 0 and 1).
import Foundation
import Vision
import AppKit

func recognize(_ path: String) -> Any {
  guard let img = NSImage(contentsOf: URL(fileURLWithPath: path))?
    .cgImage(forProposedRect: nil, context: nil, hints: nil) else { return ["error": "could not open the image"] }
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  req.automaticallyDetectsLanguage = true
  req.usesLanguageCorrection = true
  do { try VNImageRequestHandler(cgImage: img).perform([req]) } catch { return ["error": "\(error)"] }
  var out: [[String: Any]] = []
  for o in req.results ?? [] {
    guard let c = o.topCandidates(1).first else { continue }
    let b = o.boundingBox
    out.append(["x": b.minX, "y": 1 - b.maxY, "w": b.width, "h": b.height, "text": c.string, "conf": c.confidence])
  }
  return out
}

setvbuf(stdout, nil, _IOLBF, 0)
while let line = readLine() {
  let result = autoreleasepool { recognize(line) }
  let data = (try? JSONSerialization.data(withJSONObject: result)) ?? Data("[]".utf8)
  print(String(data: data, encoding: .utf8)!)
}
