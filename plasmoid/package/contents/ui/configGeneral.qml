import QtQuick
import QtQuick.Controls as QQC2
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    property alias cfg_baseUrl: urlField.text
    property alias cfg_interval: intervalBox.value

    Kirigami.FormLayout {
        QQC2.TextField {
            id: urlField
            Kirigami.FormData.label: "Panel URL:"
            placeholderText: "http://127.0.0.1:4130"
        }
        QQC2.SpinBox {
            id: intervalBox
            Kirigami.FormData.label: "Refresh (s):"
            from: 1
            to: 60
        }
    }
}
