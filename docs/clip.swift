// Adds the words to the frames drawn by make-clip.mjs and makes an MP4 (macOS only):
//   swift docs/clip.swift <folder of frames> <file.mp4>
import AppKit
import AVFoundation

let args = CommandLine.arguments, dir = args[1], out = URL(fileURLWithPath: args[2])
let W = 1920, H = 1080, FPS: Int32 = 30
let tags = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: dir + "/tags.json"))) as! [[Double]]

struct Line { let from, to: Double; let text: String }
let lines = [
  Line(from: 0.0, to: 2.9, text: "Your coding agents build a town"),
  Line(from: 3.2, to: 6.3, text: "Every file they edit is a building"),
  Line(from: 6.8, to: 9.7, text: "A failing test sets it on fire"),
  Line(from: 10.1, to: 12.5, text: "Tests pass, and the lights come on"),
]
let ink = NSColor(srgbRed: 0.09, green: 0.16, blue: 0.2, alpha: 1)

func font(_ size: CGFloat, _ weight: NSFont.Weight) -> NSFont {
  let f = NSFont.systemFont(ofSize: size, weight: weight)
  return f.fontDescriptor.withDesign(.rounded).flatMap { NSFont(descriptor: $0, size: size) } ?? f
}
// How visible something is that is on screen between two moments.
func shown(_ t: Double, _ from: Double, _ to: Double) -> CGFloat {
  let fadeIn = from == 0 ? 1 : (t - from) / 0.25
  return CGFloat(max(0, min(1, min(fadeIn, (to - t) / 0.25))))
}
// Text on a rounded plate, centered on x, with its middle at y.
func plate(_ text: String, x: CGFloat, y: CGFloat, size: CGFloat, alpha: CGFloat) {
  guard alpha > 0 else { return }
  let s = NSAttributedString(string: text, attributes: [.font: font(size, .bold), .foregroundColor: ink.withAlphaComponent(alpha)])
  let b = s.size(), box = NSRect(x: x - b.width / 2 - size * 0.6, y: y - size * 0.85, width: b.width + size * 1.2, height: size * 1.7)
  NSColor.white.withAlphaComponent(0.95 * alpha).setFill()
  NSBezierPath(roundedRect: box, xRadius: size * 0.5, yRadius: size * 0.5).fill()
  s.draw(at: NSPoint(x: x - b.width / 2, y: y - b.height / 2))
}
func words(_ text: String, y: CGFloat, size: CGFloat, weight: NSFont.Weight, alpha: CGFloat) {
  let s = NSAttributedString(string: text, attributes: [.font: font(size, weight), .foregroundColor: NSColor.white.withAlphaComponent(alpha)])
  s.draw(at: NSPoint(x: (CGFloat(W) - s.size().width) / 2, y: y))
}

func overlay(_ i: Int) {
  let t = Double(i) / Double(FPS), tag = tags[i]
  for l in lines { plate(l.text, x: CGFloat(W) / 2, y: 88, size: 62, alpha: shown(t, l.from, l.to)) }
  if tag[2] > 0 { plate("reset.ts", x: tag[0], y: CGFloat(H) - tag[1] - 36, size: 36, alpha: shown(t, 4.2, 9.7)) }
  let end = shown(t, 12.7, 99)
  if end > 0 {
    NSColor(srgbRed: 0.03, green: 0.1, blue: 0.16, alpha: 0.5 * end).setFill()
    NSRect(x: 0, y: 0, width: W, height: H).fill()
    words("Agent Arcadia", y: 560, size: 150, weight: .heavy, alpha: end)
    words("Watch your coding agents build", y: 470, size: 56, weight: .semibold, alpha: end)
    plate("github.com/MakeanyTech/AgentArcadia", x: CGFloat(W) / 2, y: 370, size: 46, alpha: end)
  }
}

// Made beside the frames first: the writer can leave a working file behind.
let made = URL(fileURLWithPath: dir + "/clip.mp4"), files = FileManager.default
try? files.removeItem(at: made)
let writer = try AVAssetWriter(outputURL: made, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: W, AVVideoHeightKey: H,
  AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
  AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 5_000_000, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel],
])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: W, kCVPixelBufferHeightKey as String: H,
])
writer.shouldOptimizeForNetworkUse = true
writer.add(input)
guard writer.startWriting() else { fatalError("\(writer.error!)") }
writer.startSession(atSourceTime: .zero)
let space = CGColorSpace(name: CGColorSpace.sRGB)!
for i in 0..<tags.count {
  try autoreleasepool {
    while !input.isReadyForMoreMediaData { usleep(2000) }
    let png = try Data(contentsOf: URL(fileURLWithPath: String(format: "%@/%04d.png", dir, i)))
    let image = CGImage(pngDataProviderSource: CGDataProvider(data: png as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!.copy(colorSpace: space)!
    var buffer: CVPixelBuffer?
    CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &buffer)
    CVPixelBufferLockBaseAddress(buffer!, [])
    let c = CGContext(data: CVPixelBufferGetBaseAddress(buffer!), width: W, height: H, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer!), space: space, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    c.draw(image, in: CGRect(x: 0, y: 0, width: W, height: H))
    NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
    overlay(i)
    c.flush()
    CVPixelBufferUnlockBaseAddress(buffer!, [])
    guard adaptor.append(buffer!, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: FPS)) else { fatalError("\(writer.error!)") }
  }
}
input.markAsFinished()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
guard writer.status == .completed else { fatalError("\(writer.error!)") }
try? files.removeItem(at: out)
try files.copyItem(at: made, to: out)
print("\(out.path): \(tags.count) frames")
