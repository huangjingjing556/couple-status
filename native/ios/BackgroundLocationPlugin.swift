import Foundation
import CoreLocation
import Capacitor

/**
 * Background location manager singleton. Kept alive for the whole app lifetime
 * so CLLocationManager continues delivering updates while the app is backgrounded
 * or the screen is locked (requires UIBackgroundModes = location in Info.plist).
 */
final class LocationBackgroundManager: NSObject, CLLocationManagerDelegate {
    static let shared = LocationBackgroundManager()

    private let manager = CLLocationManager()
    private var timer: Timer?
    private var code = ""
    private var token = ""
    private var serverUrl = ""
    private var intervalSec = 60
    private var latest: CLLocation?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.allowsBackgroundLocationUpdates = true
        manager.pausesLocationUpdatesAutomatically = false
        manager.activityType = .other
        manager.distanceFilter = kCLDistanceFilterNone
    }

    func start(code: String, token: String, serverUrl: String, intervalSec: Int) -> Bool {
        self.code = code
        self.token = token
        self.serverUrl = serverUrl
        self.intervalSec = max(15, intervalSec)

        let status = CLLocationManager.authorizationStatus()
        if status == .notDetermined {
            manager.requestAlwaysAuthorization()
            return true
        }
        if status == .denied || status == .restricted {
            return false
        }
        beginUpdates()
        return true
    }

    private func beginUpdates() {
        manager.startUpdatingLocation()
        if timer == nil {
            timer = Timer.scheduledTimer(withTimeInterval: TimeInterval(intervalSec), repeats: true) { [weak self] _ in
                self?.reportOnce()
            }
        }
        reportOnce()
    }

    func stop() {
        manager.stopUpdatingLocation()
        timer?.invalidate()
        timer = nil
        latest = nil
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        latest = locations.last
        reportOnce()
    }

    func locationManager(_ manager: CLLocationManager, didChangeAuthorization status: CLAuthorizationStatus) {
        if status == .authorizedAlways || status == .authorizedWhenInUse {
            beginUpdates()
        } else if status == .denied || status == .restricted {
            stop()
        }
    }

    private func reportOnce() {
        guard let loc = latest, !code.isEmpty, !token.isEmpty, !serverUrl.isEmpty else { return }
        let url = URL(string: serverUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/location")!
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = [
            "code": code,
            "token": token,
            "lat": loc.coordinate.latitude,
            "lng": loc.coordinate.longitude
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req).resume()
    }
}

@objc(BackgroundLocationPlugin)
public class BackgroundLocationPlugin: CAPPlugin {
    @objc func start(_ call: CAPPluginCall) {
        let code = call.getString("code") ?? ""
        let token = call.getString("token") ?? ""
        let serverUrl = call.getString("serverUrl") ?? ""
        let intervalSec = call.getInt("intervalSec") ?? 60
        let ok = LocationBackgroundManager.shared.start(
            code: code, token: token, serverUrl: serverUrl, intervalSec: intervalSec
        )
        if ok {
            call.resolve(["started": true])
        } else {
            call.reject("需要「始终允许」定位权限才能后台共享位置")
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        LocationBackgroundManager.shared.stop()
        call.resolve(["started": false])
    }
}
