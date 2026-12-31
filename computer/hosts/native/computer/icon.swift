import AppKit

// Use the local Mac's emoji font for this development bundle.
let icons = URL(fileURLWithPath: CommandLine.arguments[1])
let glyph = NSAttributedString(string: "🖥️", attributes: [
    .font: NSFont(name: "Apple Color Emoji", size: 660)!
])
let size = glyph.size()
for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let side = points * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        let context = NSGraphicsContext(bitmapImageRep: bitmap)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        context.cgContext.scaleBy(x: CGFloat(side) / 1024, y: CGFloat(side) / 1024)
        let tile = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824),
                                xRadius: 185, yRadius: 185)
        NSColor(srgbRed: 0.09, green: 0.11, blue: 0.15, alpha: 1).setFill()
        tile.fill()
        glyph.draw(at: NSPoint(x: (1024 - size.width) / 2, y: (1024 - size.height) / 2))
        NSGraphicsContext.restoreGraphicsState()
        let name = "icon_\(points)x\(points)\(scale == 2 ? "@2x" : "").png"
        try bitmap.representation(using: .png, properties: [:])!.write(to: icons.appendingPathComponent(name))
    }
}
