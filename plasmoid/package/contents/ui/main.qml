import QtQuick
import QtQuick.Layouts
import org.kde.plasma.plasmoid
import org.kde.plasma.components as PC3
import org.kde.kirigami as Kirigami

PlasmoidItem {
    id: root

    property var snap: null
    property bool online: false
    readonly property string baseUrl: (Plasmoid.configuration.baseUrl || "http://127.0.0.1:4130").replace(/\/+$/, "")

    readonly property color cOk1: "#00e5ff"
    readonly property color cOk2: "#ff2bd6"
    readonly property color cWarn: "#ffb020"
    readonly property color cHot: "#ff3b5c"

    preferredRepresentation: compactRepresentation
    toolTipMainText: "System Bar"
    toolTipSubText: online ? "Live from " + baseUrl : "Offline: " + baseUrl

    function num(v) { return (v === null || v === undefined || isNaN(Number(v))) ? null : Number(v) }
    function f(v, d) { var n = num(v); return n === null ? "—" : n.toFixed(d) }
    function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x) }
    function tempFrac(t) { var n = num(t); return n === null ? 0 : clamp01((n - 25) / 70) }
    function tempLevel(t) { var n = num(t); return n === null ? 0 : (n >= 85 ? 2 : (n >= 75 ? 1 : 0)) }
    function pctLevel(p) { var n = num(p); return n === null ? 0 : (n >= 90 ? 2 : (n >= 75 ? 1 : 0)) }
    function vramFrac(g) {
        var u = num(g && g.vram_used_gb), t = num(g && g.vram_total_gb)
        return (u === null || !t) ? 0 : clamp01(u / t)
    }
    function tempText(t) { var n = num(t); return n === null ? "—" : Math.round(n) + "°" }
    function gpu(i) { return (snap && snap.gpus && snap.gpus[i]) || ({}) }

    function fetchNow() {
        var x = new XMLHttpRequest()
        x.onreadystatechange = function () {
            if (x.readyState !== XMLHttpRequest.DONE) return
            if (x.status === 200) {
                try {
                    var s = JSON.parse(x.responseText)
                    snap = s
                    online = s.ok !== false
                    return
                } catch (e) {}
            }
            online = false
        }
        x.open("GET", baseUrl + "/api/metrics")
        x.send()
    }

    Timer {
        interval: Math.max(1, Plasmoid.configuration.interval || 2) * 1000
        running: true
        repeat: true
        triggeredOnStart: true
        onTriggered: root.fetchNow()
    }

    component Metric: ColumnLayout {
        id: m
        property string label
        property string value
        property string sub
        property real fraction: 0
        property int level: 0
        spacing: 2
        Layout.alignment: Qt.AlignVCenter
        Layout.minimumWidth: Kirigami.Units.gridUnit * 6

        RowLayout {
            spacing: Kirigami.Units.smallSpacing
            PC3.Label {
                text: m.label
                font.pixelSize: Kirigami.Theme.smallFont.pixelSize
                font.weight: Font.DemiBold
                font.letterSpacing: 1
                opacity: 0.65
            }
            PC3.Label {
                text: m.sub
                visible: m.sub.length > 0
                font.pixelSize: Kirigami.Theme.smallFont.pixelSize
                color: m.level === 2 ? root.cHot : (m.level === 1 ? root.cWarn : Kirigami.Theme.textColor)
                opacity: m.level === 0 ? 0.65 : 1
            }
            Item { Layout.fillWidth: true }
            PC3.Label {
                text: m.value
                font.weight: Font.Bold
                font.features: { "tnum": 1 }
            }
        }
        Rectangle {
            id: track
            Layout.fillWidth: true
            implicitHeight: 3
            radius: 1.5
            color: Qt.rgba(Kirigami.Theme.textColor.r, Kirigami.Theme.textColor.g, Kirigami.Theme.textColor.b, 0.15)
            Rectangle {
                height: parent.height
                radius: parent.radius
                width: parent.width * m.fraction
                Behavior on width { NumberAnimation { duration: 600; easing.type: Easing.OutCubic } }
                gradient: Gradient {
                    orientation: Gradient.Horizontal
                    GradientStop { position: 0; color: m.level === 2 ? "#ff8fa3" : (m.level === 1 ? "#ffe08a" : root.cOk1) }
                    GradientStop { position: 1; color: m.level === 2 ? root.cHot : (m.level === 1 ? root.cWarn : root.cOk2) }
                }
            }
        }
    }

    compactRepresentation: MouseArea {
        id: compact
        Layout.minimumWidth: row.implicitWidth + Kirigami.Units.smallSpacing * 2
        Layout.preferredWidth: Layout.minimumWidth
        hoverEnabled: true
        onClicked: root.expanded = !root.expanded
        opacity: root.online ? 1 : 0.45

        RowLayout {
            id: row
            anchors.fill: parent
            anchors.leftMargin: Kirigami.Units.smallSpacing
            anchors.rightMargin: Kirigami.Units.smallSpacing
            spacing: Kirigami.Units.largeSpacing * 2

            Metric {
                label: "CPU"
                value: root.tempText(root.snap && root.snap.cpu && root.snap.cpu.temp)
                sub: root.f(root.snap && root.snap.cpu && root.snap.cpu.usage, 0) + "%"
                fraction: root.tempFrac(root.snap && root.snap.cpu && root.snap.cpu.temp)
                level: root.tempLevel(root.snap && root.snap.cpu && root.snap.cpu.temp)
            }
            Metric {
                label: "GPU1"
                value: root.f(root.gpu(0).vram_used_gb, 1) + "/" + root.f(root.gpu(0).vram_total_gb, 0) + "G"
                sub: root.tempText(root.gpu(0).temp)
                fraction: root.vramFrac(root.gpu(0))
                level: root.tempLevel(root.gpu(0).temp)
            }
            Metric {
                label: "GPU2"
                value: root.f(root.gpu(1).vram_used_gb, 1) + "/" + root.f(root.gpu(1).vram_total_gb, 0) + "G"
                sub: root.tempText(root.gpu(1).temp)
                fraction: root.vramFrac(root.gpu(1))
                level: root.tempLevel(root.gpu(1).temp)
            }
            Metric {
                label: "DDR5"
                value: root.f(root.snap && root.snap.ram && root.snap.ram.used_gb, 0) + "/" + root.f(root.snap && root.snap.ram && root.snap.ram.total_gb, 0) + "G"
                sub: root.tempText(root.snap && root.snap.ram && root.snap.ram.temp)
                fraction: root.num(root.snap && root.snap.ram && root.snap.ram.percent) === null ? 0 : root.clamp01(root.snap.ram.percent / 100)
                level: root.tempLevel(root.snap && root.snap.ram && root.snap.ram.temp)
            }
        }
    }

    fullRepresentation: ColumnLayout {
        Layout.preferredWidth: Kirigami.Units.gridUnit * 18
        spacing: Kirigami.Units.smallSpacing

        component Line: RowLayout {
            property string k
            property string v
            PC3.Label { text: parent.k; opacity: 0.7; Layout.fillWidth: true }
            PC3.Label { text: parent.v; font.weight: Font.DemiBold }
        }

        Kirigami.Heading { text: "System"; level: 3 }
        Line { k: "CPU"; v: root.tempText(root.snap && root.snap.cpu && root.snap.cpu.temp) + "  ·  " + root.f(root.snap && root.snap.cpu && root.snap.cpu.usage, 0) + " %  ·  " + root.f(root.snap && root.snap.cpu && root.snap.cpu.freq_mhz / 1000, 1) + " GHz" }
        Line { k: "GPU 1 VRAM"; v: root.f(root.gpu(0).vram_used_gb, 1) + " / " + root.f(root.gpu(0).vram_total_gb, 1) + " GB" }
        Line { k: "GPU 1"; v: root.tempText(root.gpu(0).temp) + "  ·  " + root.f(root.gpu(0).usage, 0) + " %  ·  " + root.f(root.gpu(0).power_w, 0) + " W" }
        Line { k: "GPU 2 VRAM"; v: root.f(root.gpu(1).vram_used_gb, 1) + " / " + root.f(root.gpu(1).vram_total_gb, 1) + " GB" }
        Line { k: "GPU 2"; v: root.tempText(root.gpu(1).temp) + "  ·  " + root.f(root.gpu(1).usage, 0) + " %  ·  " + root.f(root.gpu(1).power_w, 0) + " W" }
        Line { k: "DDR5"; v: root.f(root.snap && root.snap.ram && root.snap.ram.used_gb, 1) + " / " + root.f(root.snap && root.snap.ram && root.snap.ram.total_gb, 1) + " GB  ·  " + root.tempText(root.snap && root.snap.ram && root.snap.ram.temp) }
        PC3.Button {
            Layout.alignment: Qt.AlignRight
            icon.name: "internet-web-browser"
            text: "Open dashboard"
            onClicked: Qt.openUrlExternally(root.baseUrl + "/")
        }
    }
}
