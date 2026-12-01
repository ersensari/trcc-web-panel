import QtQuick
import QtQuick.Controls as QQC2
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    property alias cfg_gpu1: gpu1Field.text
    property alias cfg_gpu2: gpu2Field.text
    property alias cfg_ramLabel: ramLabelField.text
    property alias cfg_ramTempSensors: ramTempField.text
    property alias cfg_interval: intervalBox.value
    property alias cfg_dashboardUrl: urlField.text

    Kirigami.FormLayout {
        QQC2.TextField {
            id: gpu1Field
            Kirigami.FormData.label: "GPU 1 sensor:"
            placeholderText: "gpu0  (see: kstatsviewer --list | grep name)"
        }
        QQC2.TextField {
            id: gpu2Field
            Kirigami.FormData.label: "GPU 2 sensor:"
            placeholderText: "gpu1  (empty = hide)"
        }
        QQC2.TextField {
            id: ramLabelField
            Kirigami.FormData.label: "RAM label:"
        }
        QQC2.TextField {
            id: ramTempField
            Kirigami.FormData.label: "RAM temp sensors:"
            placeholderText: "comma separated, the highest is shown"
        }
        QQC2.SpinBox {
            id: intervalBox
            Kirigami.FormData.label: "Refresh (s):"
            from: 1
            to: 60
        }
        QQC2.TextField {
            id: urlField
            Kirigami.FormData.label: "Dashboard URL:"
            placeholderText: "optional, opened from the popup"
        }
    }
}
