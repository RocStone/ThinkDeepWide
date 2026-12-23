import AppKit

// Native text rendering keeps the bilingual Finder background crisp at both scales.
struct Copy: Decodable {
    let title: String
    let install: String
    let trust: String
    let open: String
    let apology: String
}
struct Guide: Decodable { let en: Copy; let zh: Copy; let releaseUrl: String }
let args = CommandLine.arguments
guard args.count == 4 else { fatalError("Expected copy JSON, output directory, notarized/unnotarized") }
let guide = try JSONDecoder().decode(Guide.self, from: Data(contentsOf: URL(fileURLWithPath: args[1])))
let output = URL(fileURLWithPath: args[2], isDirectory: true)
let notarized = args[3] == "notarized"
try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
let width: CGFloat = 940
let height: CGFloat = notarized ? 430 : 790
let ink = NSColor(calibratedRed: 0.13, green: 0.17, blue: 0.23, alpha: 1)
let muted = NSColor(calibratedRed: 0.29, green: 0.34, blue: 0.40, alpha: 1)

func text(_ value: String, x: CGFloat, y: CGFloat, size: CGFloat, weight: NSFont.Weight = .regular, color: NSColor = ink, maxWidth: CGFloat = 828) -> CGFloat {
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing = 4
    let string = NSAttributedString(string: value, attributes: [
        .font: NSFont.systemFont(ofSize: size, weight: weight),
        .foregroundColor: color,
        .paragraphStyle: paragraph,
    ])
    let bounds = string.boundingRect(with: NSSize(width: maxWidth, height: 1000), options: [.usesLineFragmentOrigin, .usesFontLeading])
    let h = ceil(bounds.height)
    string.draw(with: NSRect(x: x, y: height - y - h, width: maxWidth, height: h), options: [.usesLineFragmentOrigin, .usesFontLeading])
    return h
}
for scale in [1, 2] {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(width) * scale, pixelsHigh: Int(height) * scale, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    bitmap.size = NSSize(width: width, height: height)
    NSGraphicsContext.saveGraphicsState()
    let context = NSGraphicsContext(bitmapImageRep: bitmap)!
    NSGraphicsContext.current = context
    NSColor(calibratedRed: 0.965, green: 0.973, blue: 0.984, alpha: 1).setFill()
    NSBezierPath(rect: NSRect(x: 0, y: 0, width: width, height: height)).fill()
    _ = text(guide.en.title, x: 56, y: 24, size: 27, weight: .semibold)
    // Finder places the real app and Applications icons at x=240 / 700, y=124.
    _ = text("→", x: 450, y: 95, size: 38, color: muted, maxWidth: 60)
    var y: CGFloat = 218
    for (index, copy) in [guide.en, guide.zh].enumerated() {
        if index == 1 {
            NSColor(calibratedWhite: 0.83, alpha: 1).setStroke()
            let line = NSBezierPath()
            line.move(to: NSPoint(x: 56, y: height - y))
            line.line(to: NSPoint(x: 884, y: height - y))
            line.stroke()
            y += 18
        }
        y += text(index == 0 ? "GET STARTED" : copy.title, x: 56, y: y, size: 16, weight: .semibold) + 10
        let paragraphs = notarized ? [copy.install] : [copy.install, copy.trust, copy.open]
        for (number, paragraph) in paragraphs.enumerated() {
            y += text("\(number + 1). \(paragraph)", x: 56, y: y, size: 16) + 10
        }
        if !notarized {
            y += text(copy.apology, x: 56, y: y + 2, size: 15, color: muted) + 22
        }
    }
    guard y < height - 20 else { fatalError("Installation copy overflows the DMG window: \(y) > \(height)") }
    NSGraphicsContext.restoreGraphicsState()
    let filename = scale == 1 ? "background.png" : "background@2x.png"
    try bitmap.representation(using: .png, properties: [:])!.write(to: output.appendingPathComponent(filename))
}
func section(_ copy: Copy) -> String {
    let steps = notarized ? [copy.install] : [copy.install, copy.trust, copy.open]
    return copy.title + "\n\n" + steps.enumerated().map { "\($0.offset + 1). \($0.element)" }.joined(separator: "\n\n") + (notarized ? "" : "\n\n" + copy.apology)
}
try (section(guide.en) + "\n\n---\n\n" + section(guide.zh) + "\n\n" + guide.releaseUrl + "\n").write(to: output.appendingPathComponent("Installation.txt"), atomically: true, encoding: .utf8)
