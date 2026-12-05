import Foundation
import RealityKit

@main
struct Capture {
    static func main() async {
        guard PhotogrammetrySession.isSupported else {
            FileHandle.standardError.write(Data("Object Capture unavailable on this Mac.\n".utf8))
            exit(1)
        }
        if CommandLine.arguments.dropFirst() == ["--check"] {
            print("Object Capture available")
            return
        }
        guard CommandLine.arguments.count == 3 else { exit(2) }
        let input = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let output = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
        do {
            var config = PhotogrammetrySession.Configuration()
            config.ignoreBoundingBox = true
            config.isObjectMaskingEnabled = false
            config.featureSensitivity = .high
            let session = try PhotogrammetrySession(input: input, configuration: config)
            try session.process(requests: [.modelFile(url: output, detail: .medium)])
            var producedModel = false
            for try await event in session.outputs {
                switch event {
                case .requestProgress(_, let fraction):
                    print("PROGRESS \(Int(fraction * 100))")
                    fflush(stdout)
                case .requestComplete(_, let result):
                    if case .modelFile = result { producedModel = true }
                case .requestError(_, let error):
                    throw error
                case .processingComplete:
                    if producedModel { return }
                    throw CocoaError(.fileWriteUnknown)
                case .processingCancelled:
                    throw CancellationError()
                default:
                    break
                }
            }
            throw CocoaError(.fileWriteUnknown)
        } catch {
            FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
            exit(1)
        }
    }
}
