import QtQuick
import QtQuick.Layouts
import QtQml.Models
import org.kde.plasma.plasmoid
import org.kde.plasma.components as PC3
import org.kde.kirigami as Kirigami
import org.kde.ksysguard.sensors as Sensors

// Reads KDE's own system sensors (KSystemStats), no web panel or TRCC needed.
PlasmoidItem {
    id: root

    readonly property int rate: Math.max(1, Plasmoid.configuration.interval || 2) * 1000
    readonly property string g1: (Plasmoid.configuration.gpu1 || "").trim()
    readonly property string g2: (Plasmoid.configuration.gpu2 || "").trim()
    readonly property string dashboardUrl: (Plasmoid.configuration.dashboardUrl || "").trim()
    readonly property var ramTempIds: (Plasmoid.configuration.ramTempSensors || "").split(",")
        .map(function (s) { return s.trim() }).filter(function (s) { return s.length > 0 })

    readonly property color cOk1: "#00e5ff"
    readonly property color cOk2: "#ff2bd6"
    readonly property color cWarn: "#ffb020"
    readonly property color cHot: "#ff3b5c"
    readonly property real gib: 1024 * 1024 * 1024

    preferredRepresentation: compactRepresentation
    toolTipMainText: "System Bar"
    toolTipSubText: "KDE system sensors"

    component S: Sensors.Sensor { updateRateLimit: root.rate }

    S { id: cpuUsage; sensorId: "cpu/all/usage" }
    S { id: cpuTemp; sensorId: "cpu/all/maximumTemperature" }
    S { id: cpuFreq; sensorId: "cpu/all/averageFrequency" }
    S { id: ramUsed; sensorId: "memory/physical/application" }
    S { id: ramTotal; sensorId: "memory/physical/total" }
    S { id: ramPct; sensorId: "memory/physical/applicationPercent" }
    S { id: g1Used; sensorId: root.g1 ? "gpu/" + root.g1 + "/usedVram" : ""; enabled: root.g1.length > 0 }
    S { id: g1Total; sensorId: root.g1 ? "gpu/" + root.g1 + "/totalVram" : ""; enabled: root.g1.length > 0 }
    S { id: g1Temp; sensorId: root.g1 ? "gpu/" + root.g1 + "/temperature" : ""; enabled: root.g1.length > 0 }
    S { id: g1Usage; sensorId: root.g1 ? "gpu/" + root.g1 + "/usage" : ""; enabled: root.g1.length > 0 }
    S { id: g1Power; sensorId: root.g1 ? "gpu/" + root.g1 + "/power" : ""; enabled: root.g1.length > 0 }
    S { id: g2Used; sensorId: root.g2 ? "gpu/" + root.g2 + "/usedVram" : ""; enabled: root.g2.length > 0 }
    S { id: g2Total; sensorId: root.g2 ? "gpu/" + root.g2 + "/totalVram" : ""; enabled: root.g2.length > 0 }
    S { id: g2Temp; sensorId: root.g2 ? "gpu/" + root.g2 + "/temperature" : ""; enabled: root.g2.length > 0 }
    S { id: g2Usage; sensorId: root.g2 ? "gpu/" + root.g2 + "/usage" : ""; enabled: root.g2.length > 0 }
    S { id: g2Power; sensorId: root.g2 ? "gpu/" + root.g2 + "/power" : ""; enabled: root.g2.length > 0 }

    Instantiator {
        id: ramTemps
        model: root.ramTempIds
        delegate: S {
            sensorId: modelData
            onValueChanged: root.ramTempTick++
        }
    }
    property int ramTempTick: 0
    readonly property var ramTemp: {
        var tick = ramTempTick
        var best = null
        for (var i = 0; i < ramTemps.count; i++) {
            var o = ramTemps.objectAt(i)
            var v = o ? num(o.value) : null
            if (v !== null && v > 0 && (best === null || v > best)) best = v
        }
        return best
    }

    function num(v) { return (v === null || v === undefined || v === "" || isNaN(Number(v))) ? null : Number(v) }
    function f(v, d) { var n = num(v); return n === null ? "—" : n.toFixed(d) }
    function gb(v, d) { var n = num(v); return n === null ? "—" : (n / gib).toFixed(d) }
    function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x) }
    function tempFrac(t) { var n = num(t); return n === null ? 0 : clamp01((n - 25) / 70) }
    function tempLevel(t) { var n = num(t); return n === null ? 0 : (n >= 85 ? 2 : (n >= 75 ? 1 : 0)) }
    function frac(u, t) { var a = num(u), b = num(t); return (a === null || !b) ? 0 : clamp01(a / b) }
    function tempText(t) { var n = num(t); return (n === null || n <= 0) ? "—" : Math.round(n) + "°" }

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
        Layout.minimumWidth: row.implicitWidth + Kirigami.Units.smallSpacing * 2
        Layout.preferredWidth: Layout.minimumWidth
        hoverEnabled: true
        onClicked: root.expanded = !root.expanded

        RowLayout {
            id: row
            anchors.fill: parent
            anchors.leftMargin: Kirigami.Units.smallSpacing
            anchors.rightMargin: Kirigami.Units.smallSpacing
            spacing: Kirigami.Units.largeSpacing * 2

            Metric {
                label: "CPU"
                value: root.tempText(cpuTemp.value)
                sub: root.f(cpuUsage.value, 0) + "%"
                fraction: root.tempFrac(cpuTemp.value)
                level: root.tempLevel(cpuTemp.value)
            }
            Metric {
                visible: root.g1.length > 0
                label: "GPU1"
                value: root.gb(g1Used.value, 1) + "/" + root.gb(g1Total.value, 0) + "G"
                sub: root.tempText(g1Temp.value)
                fraction: root.frac(g1Used.value, g1Total.value)
                level: root.tempLevel(g1Temp.value)
            }
            Metric {
                visible: root.g2.length > 0
                label: "GPU2"
                value: root.gb(g2Used.value, 1) + "/" + root.gb(g2Total.value, 0) + "G"
                sub: root.tempText(g2Temp.value)
                fraction: root.frac(g2Used.value, g2Total.value)
                level: root.tempLevel(g2Temp.value)
            }
            Metric {
                label: Plasmoid.configuration.ramLabel || "RAM"
                value: root.gb(ramUsed.value, 0) + "/" + root.gb(ramTotal.value, 0) + "G"
                sub: root.tempText(root.ramTemp)
                fraction: root.num(ramPct.value) === null ? 0 : root.clamp01(ramPct.value / 100)
                level: root.tempLevel(root.ramTemp)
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
        Line { k: "CPU"; v: root.tempText(cpuTemp.value) + "  ·  " + root.f(cpuUsage.value, 0) + " %  ·  " + (root.num(cpuFreq.value) === null ? "—" : (cpuFreq.value / 1000).toFixed(1)) + " GHz" }
        Line { visible: root.g1.length > 0; k: "GPU 1 VRAM"; v: root.gb(g1Used.value, 1) + " / " + root.gb(g1Total.value, 1) + " GB" }
        Line { visible: root.g1.length > 0; k: "GPU 1"; v: root.tempText(g1Temp.value) + "  ·  " + root.f(g1Usage.value, 0) + " %  ·  " + root.f(g1Power.value, 0) + " W" }
        Line { visible: root.g2.length > 0; k: "GPU 2 VRAM"; v: root.gb(g2Used.value, 1) + " / " + root.gb(g2Total.value, 1) + " GB" }
        Line { visible: root.g2.length > 0; k: "GPU 2"; v: root.tempText(g2Temp.value) + "  ·  " + root.f(g2Usage.value, 0) + " %  ·  " + root.f(g2Power.value, 0) + " W" }
        Line { k: Plasmoid.configuration.ramLabel || "RAM"; v: root.gb(ramUsed.value, 1) + " / " + root.gb(ramTotal.value, 1) + " GB  ·  " + root.tempText(root.ramTemp) }
        PC3.Button {
            visible: root.dashboardUrl.length > 0
            Layout.alignment: Qt.AlignRight
            icon.name: "internet-web-browser"
            text: "Open dashboard"
            onClicked: Qt.openUrlExternally(root.dashboardUrl)
        }
    }
}
