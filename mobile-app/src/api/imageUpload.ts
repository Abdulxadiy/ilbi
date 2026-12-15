import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { appendLocalUpload } from './localMultipart';

export type ImageSource = 'library' | 'camera';

/** Keep the system picker (or camera) and its eventual upload bound to the initiating account/store. */
export async function pickImageUpload(field: 'avatar' | 'image', assertCurrent: () => void, source: ImageSource = 'library'): Promise<FormData | null> {
  const permission = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  assertCurrent();
  if (!permission.granted) throw Error(source === 'camera' ? 'Kameraga ruxsat berilmadi. Telefon sozlamalarida ILBI uchun kamerani yoqing.' : 'Galereyaga kirish ruxsati berilmadi.');
  // A square, lightly compressed photo: the server shrinks it again for the gallery.
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.7 };
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  assertCurrent();
  if (result.canceled) return null;
  const asset = result.assets?.[0];
  if (!asset?.uri) throw Error('Tanlangan rasmni ochib bo‘lmadi. Qayta tanlang.');
  const body = new FormData();
  if (Platform.OS === 'web') {
    if (!asset.file) throw Error('Tanlangan rasm faylini ochib bo‘lmadi. Qayta tanlang.');
    body.append(field, asset.file, asset.fileName || 'image.jpg');
  } else {
    appendLocalUpload(body, field, { uri: asset.uri, name: asset.fileName || 'image.jpg', type: asset.mimeType || 'image/jpeg' });
  }
  return body;
}
