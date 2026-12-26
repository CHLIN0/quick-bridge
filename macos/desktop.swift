import AppKit
import ApplicationServices

var mayHaveSubmitted = false
var undoDraft: (() -> Void)?
func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    if !mayHaveSubmitted { undoDraft?() }
    exit(mayHaveSubmitted ? 1 : 75)
}
guard AXIsProcessTrusted() else { fail("Allow Accessibility for the launching host in System Settings.") }
let bundle = "com.amazon.QuickWork.mac"
guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first(where: {
    $0.bundleURL?.path == "/Applications/Amazon Quick.app"
}) else { fail("Open /Applications/Amazon Quick.app and sign in with your personal account.") }
typealias AX = AXUIElement
let root = AXUIElementCreateApplication(app.processIdentifier)
func attr(_ el: AX, _ key: String) -> AnyObject? {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, key as CFString, &v) == .success else { return nil }
    return v
}
func str(_ el: AX, _ key: String) -> String { attr(el,key) as? String ?? "" }
func role(_ el: AX) -> String { str(el,"AXRole") }
func label(_ el: AX) -> String { str(el,"AXDescription") + str(el,"AXTitle") }
func walk(_ el: AX, _ depth: Int = 0) -> [AX] {
    if depth > 60 { return [] }
    return [el] + ((attr(el,"AXChildren") as? [AX]) ?? []).flatMap { walk($0,depth+1) }
}
func nodes() -> [AX] {
    guard let w = attr(root,"AXMainWindow") else { return [] }
    return walk(w as! AX)
}
struct Screen {
    let all: [AX]
    let home: Bool
    let id: String
    let box: AX?
    let signed: Bool
    let replies: [Int]
    init() {
        let a = nodes()
        all = a
        let urls = a.filter{role($0)=="AXWebArea"}.compactMap{attr($0,"AXURL") as? URL}
        home = urls.count == 1 && urls[0].absoluteString == "file:///"
        id = urls.count == 1 && urls[0].pathComponents.count >= 3 && urls[0].pathComponents[1]=="chat" ? urls[0].pathComponents[2] : ""
        let boxes = a.filter{role($0)=="AXTextArea"}
        box = boxes.count == 1 ? boxes[0] : nil
        signed = a.contains{label($0).hasPrefix("User menu:")}
        replies = a.indices.filter{label(a[$0])=="Speak message"}
    }
    func control(_ name:String) -> AX? { all.first{label($0)==name} }
}
func frontmost() -> Bool { attr(root,"AXFrontmost") as? Bool == true }
func waitFor(_ seconds: Double, submitted: Bool = false, _ test:(Screen)->Bool) -> Screen {
    var until = Date().addingTimeInterval(seconds)
    repeat {
        checkClient()
        let screen = Screen()
        if submitted && screen.control("Stop generating") != nil { until = Date().addingTimeInterval(seconds) }
        if test(screen) { return screen }
        RunLoop.current.run(until:Date().addingTimeInterval(0.25))
    } while Date() < until
    if submitted { fail("Already submitted. Check Quick before retrying.") }
    fail("Quick UI timed out. Check Quick before starting another session.")
}
let lock = open(app.bundleURL!.path,O_RDONLY)
guard lock >= 0, flock(lock, LOCK_EX | LOCK_NB) == 0 else { fail("Quick is busy") }
func currentPlan() -> String {
    let before = Screen()
    guard let menu = before.all.first(where:{role($0)=="AXPopUpButton" && label($0).hasPrefix("User menu:")}),
          !before.all.contains(where:{role($0)=="AXMenuItem" && label($0)=="Manage account"}),
          AXUIElementPerformAction(menu,"AXPress" as CFString) == .success else { return "Unknown" }
    defer { _ = AXUIElementPerformAction(menu,"AXPress" as CFString) }
    for _ in 0..<12 {
        Thread.sleep(forTimeInterval:0.1)
        let a = nodes()
        guard let start = a.firstIndex(where:{CFEqual($0,menu)}) else { continue }
        guard let panel = a.dropFirst(start+1).prefix(6).first(where:{role($0)=="AXMenu"}) else { continue }
        let values = walk(panel).prefix(while:{role($0) != "AXMenuItem"}).filter{role($0)=="AXStaticText"}.map{str($0,"AXValue")}
        if values.contains("Monthly usage"), let tier = values.first(where:{["Free plan","Plus plan"].contains($0)}) { return tier }
    }
    return "Unknown"
}
let strict = CommandLine.arguments.contains("--require-plus")
if strict || CommandLine.arguments.contains("--plan") {
    let plan = currentPlan()
    if strict && plan != "Plus plan" { fail("Quick Desktop shows " + plan + ". Plus required. No message sent.") }
    if CommandLine.arguments.contains("--plan") { print(plan); exit(0) }
}
if CommandLine.arguments.contains("--doctor") {
    let s = Screen()
    guard s.signed else { fail("Sign in inside Quick Desktop and open a chat.") }
    print("Signed in. Foreground:",frontmost(),"Chat button:",s.control("Chat") != nil,"draft length:",s.box.map{str($0,"AXValue").count} ?? -1,"replies:",s.replies.count)
    exit(0)
}
struct Input: Decodable { let text:String; let id:String; let count:Int }
guard let line = readLine(), let input = try? JSONDecoder().decode(Input.self,from:Data(line.utf8)) else { fail("Missing turn") }
func checkClient() {
    var fd = pollfd(fd:STDIN_FILENO,events:Int16(POLLIN),revents:0)
    if poll(&fd,1,0) != 0 { fail("Client disconnected or cancelled") }
}
let initial = Screen()
guard initial.signed, let existing = initial.box else { fail("Open a signed-in Quick chat.") }
guard !frontmost() else { fail("Switch away from Quick before using background mode.") }
guard str(existing,"AXValue").isEmpty else { fail("Finish your Quick draft first") }
guard initial.control("Stop generating") == nil else { fail("Quick is generating a reply") }
checkClient()
if input.id.isEmpty && !initial.home {
    guard let chat = initial.control("Chat"), role(chat) == "AXButton",
          AXUIElementPerformAction(chat,"AXPress" as CFString) == .success else { fail("Cannot start Quick chat") }
} else if !input.id.isEmpty && initial.id != input.id {
    guard input.id.range(of:"^[a-zA-Z0-9-]{1,64}$",options:.regularExpression) != nil else { fail("Invalid chat ID") }
    let p = Process()
    p.executableURL = URL(fileURLWithPath:"/usr/bin/open")
    p.arguments = ["-g","-a",app.bundleURL!.path,"amazonquick://open-session?id="+input.id]
    try p.run()
    p.waitUntilExit()
    guard p.terminationStatus == 0 else { fail("Cannot reopen Quick chat") }
}
let target = waitFor(8) { s in
    guard !frontmost() else { fail("Quick became active. Nothing sent.") }
    guard let box = s.box, s.signed, s.replies.count == input.count,
          s.control("Stop generating") == nil, str(box,"AXValue").isEmpty else { return false }
    return input.id.isEmpty ? s.home : s.id == input.id
}
checkClient()
guard !frontmost(), let box = target.box, str(box,"AXValue").isEmpty,
    AXUIElementSetAttributeValue(box,"AXValue" as CFString,input.text as CFString) == .success else { fail("Cannot fill Quick composer") }
undoDraft = {
    let screen = Screen()
    guard !frontmost(), screen.home == target.home, screen.id == target.id, let current = screen.box,
          CFEqual(current,box), str(current,"AXValue") == input.text else { return }
    _ = AXUIElementSetAttributeValue(current,"AXValue" as CFString,"" as CFString)
}
var checks = 0
let ready = waitFor(6) { s in
    checks += 1
    if checks >= 12 {
        if s.id != target.id { fail("Quick changed chat before submission") }
        guard let current = s.box else { fail("Quick composer missing") }
        let value = str(current,"AXValue")
        if value != input.text { fail("Draft mismatch. Expected \(input.text.count) characters, found \(value.count)") }
        if s.control("Send message") == nil { fail("Quick send button missing") }
    }
    return s.home == target.home && s.id == target.id && s.box.map{str($0,"AXValue")} == input.text && s.control("Send message") != nil
}
checkClient()
if CommandLine.arguments.contains("--dry-run") {
    guard !frontmost(), let box = ready.box, str(box,"AXValue")==input.text,
          AXUIElementSetAttributeValue(box,"AXValue" as CFString,"" as CFString) == .success else { fail("Check Quick draft") }
    print("Background draft verified and cleared. No submission.")
    exit(0)
}
guard !frontmost(), ready.signed, ready.box.map({str($0,"AXValue")}) == input.text, ready.replies.count == input.count,
      let send = ready.control("Send message") else { fail("Quick send unavailable") }
checkClient()
mayHaveSubmitted = true
guard AXUIElementPerformAction(send,"AXPress" as CFString) == .success else { fail("Delivery uncertain. Check Quick before retrying.") }
var boundID = target.id
let result = waitFor(90, submitted:true) { s in
    guard s.signed else { fail("Already submitted. Check Quick login.") }
    if boundID.isEmpty {
        if s.home || s.id.isEmpty { return false }
        guard s.all.contains(where:{role($0)=="AXStaticText" && str($0,"AXValue")==input.text}) else { return false }
        boundID = s.id
    }
    guard s.id == boundID else { fail("Already submitted. Quick chat changed during turn") }
    return s.replies.count == input.count+1 && s.control("Stop generating")==nil
}
guard let end = result.replies.last,
      let toolbar = attr(result.all[end],"AXParent"),
      let message = attr(toolbar as! AX,"AXParent"),
      let children = attr(message as! AX,"AXChildren") as? [AX],
      let boundary = children.firstIndex(where:{CFEqual($0,toolbar)}),
      walk(toolbar as! AX).contains(where:{label($0)=="Add reaction"}) else { fail("Unknown Quick reply layout") }
let blocks = children.prefix(boundary).map{walk($0)}
let body = blocks.flatMap{$0}
guard !body.contains(where:{label($0)=="Speak message" || role($0)=="AXTextArea"}) else { fail("Ambiguous reply") }
let text = blocks.map { block in
    block.filter{role($0)=="AXStaticText"}.map{str($0,"AXValue")}.joined()
}.filter{!$0.isEmpty}.joined(separator:"\n")
guard !text.isEmpty else { fail("No text in Quick response") }
let output = try JSONSerialization.data(withJSONObject:["id":result.id,"text":text])
FileHandle.standardOutput.write(output)
