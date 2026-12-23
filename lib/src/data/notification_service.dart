import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart'
    show defaultTargetPlatform, kIsWeb, TargetPlatform;

class NotificationService {
  static Future<void> initialize() async {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.linux) {
      return;
    }
    try {
      final messaging = FirebaseMessaging.instance;
      await messaging.requestPermission(alert: true, badge: true, sound: true);
      FirebaseMessaging.onMessage.listen((_) {});
      messaging.onTokenRefresh.listen(_saveToken);
      final token = await messaging.getToken();
      if (token != null) await _saveToken(token);
    } catch (_) {}
  }

  static Future<void> _saveToken(String token) async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) return;
    final uid = user.uid;
    // Push tokens are private to the account holder (users/{uid}/private/account).
    await FirebaseFirestore.instance
        .collection('users')
        .doc(uid)
        .collection('private')
        .doc('account')
        .set({
          'email': user.email ?? '',
          'fcmTokens': FieldValue.arrayUnion([token]),
        }, SetOptions(merge: true));
  }
}
