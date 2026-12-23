import 'package:campus_swap/src/data/auth_repository.dart';
import 'package:campus_swap/src/models/models.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('the public profile never carries the email address or push tokens', () {
    final profile = UserProfile(
      id: 'u1',
      email: 'student@example.edu',
      displayName: 'Student',
      university: 'Uni',
      createdAt: DateTime.utc(2026, 1, 1),
      fcmTokens: const ['token'],
    );

    final json = AuthRepository.publicJson(profile);

    expect(json.containsKey('email'), isFalse);
    expect(json.containsKey('fcmTokens'), isFalse);
    expect(json['displayName'], 'Student');
    expect(json['id'], 'u1');
  });
}
